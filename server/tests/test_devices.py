"""/api/devices: list and detail."""

import pytest

from app.auth.passwords import _hasher
from tests.conftest import (
    StubMqtt,
    T,
    add_device,
    add_identity,
    add_user,
    login,
    owner_headers,
    run_sql,
)

KID_PASSWORD = "kid-password-123"

DEVICE_FIELDS = {
    "id",
    "friendly_name",
    "mqtt_account",
    "revoked",
    "last_seen_at",
    "firmware_version",
    "ota_secret_set",
    "device_token_set",
    "created_at",
    "updated_at",
    "status",
}


@pytest.fixture
def client(client):
    add_user(client.db_path, 2, "Kid")
    add_identity(client.db_path, 2, "kid", secret_hash=_hasher.hash(KID_PASSWORD))
    add_device(client.db_path, "kitchen", ota_secret="s" * 32, api_token="t" * 32)
    add_device(client.db_path, "bedroom")
    add_device(client.db_path, "attic", revoked=True)
    add_device(client.db_path, "gone", deleted=True)
    return client


def _kid_headers(client) -> dict[str, str]:
    token = login(client, "kid", KID_PASSWORD).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def _grant(client, permission: str, device_id: str | None = None) -> None:
    if device_id is None:
        run_sql(
            client.db_path,
            "INSERT INTO user_permissions (user_id, permission_id, granted_at) "
            "VALUES (2, ?, ?)",
            (permission, T),
        )
    else:
        run_sql(
            client.db_path,
            "INSERT INTO user_device_permissions (user_id, device_id, "
            "permission_id, granted_at) VALUES (2, ?, ?, ?)",
            (device_id, permission, T),
        )


def _ids(response) -> list[str]:
    return [item["id"] for item in response.json()["items"]]


@pytest.mark.parametrize("path", ["/api/devices", "/api/devices/kitchen"])
def test_requires_login(client, path):
    assert client.get(path).status_code == 401


def test_owner_sees_every_live_device(client):
    response = client.get("/api/devices", headers=owner_headers(client))

    assert response.status_code == 200
    assert _ids(response) == ["attic", "bedroom", "kitchen"]
    assert response.json()["total"] == 3


def test_global_view_sees_every_live_device(client):
    _grant(client, "device.view")

    response = client.get("/api/devices", headers=_kid_headers(client))

    assert _ids(response) == ["attic", "bedroom", "kitchen"]
    assert response.json()["total"] == 3


def test_per_device_view_sees_only_those(client):
    _grant(client, "device.view", "kitchen")
    _grant(client, "device.view", "attic")
    _grant(client, "device.control", "bedroom")

    response = client.get("/api/devices", headers=_kid_headers(client))

    assert _ids(response) == ["attic", "kitchen"]
    assert response.json()["total"] == 2


def test_no_view_sees_nothing(client):
    _grant(client, "device.control")

    response = client.get("/api/devices", headers=_kid_headers(client))

    assert response.status_code == 200
    assert response.json() == {"items": [], "total": 0, "limit": 50, "offset": 0}


def test_total_counts_visible_devices_not_the_page(client):
    _grant(client, "device.view", "kitchen")
    _grant(client, "device.view", "attic")

    response = client.get(
        "/api/devices", params={"limit": 1, "offset": 1}, headers=_kid_headers(client)
    )

    assert _ids(response) == ["kitchen"]
    assert response.json()["total"] == 2
    assert (response.json()["limit"], response.json()["offset"]) == (1, 1)


def test_list_sorts(client):
    run_sql(
        client.db_path, "UPDATE devices SET friendly_name = 'Zebra' WHERE id = 'attic'"
    )
    by_name = {"sort": "name", "order": "desc"}

    owner = client.get("/api/devices", params=by_name, headers=owner_headers(client))
    assert _ids(owner) == ["attic", "kitchen", "bedroom"]

    _grant(client, "device.view", "kitchen")
    _grant(client, "device.view", "attic")
    kid = client.get("/api/devices", params=by_name, headers=_kid_headers(client))
    assert _ids(kid) == ["attic", "kitchen"]


@pytest.mark.parametrize(
    ("query", "field"),
    [("sort=friendly_name", "sort"), ("order=down", "order")],
)
def test_bad_sort_params(client, query, field):
    r = client.get(f"/api/devices?{query}", headers=owner_headers(client))
    assert r.status_code == 422
    assert r.json()["code"] == "invalid_request"
    assert r.json()["field"] == field


def test_responses_carry_flags_not_hashes(client):
    headers = owner_headers(client)
    listed = client.get("/api/devices", headers=headers).json()["items"]
    detail = client.get("/api/devices/kitchen", headers=headers).json()

    for item in [*listed, detail]:
        assert set(item) == DEVICE_FIELDS
    assert detail["ota_secret_set"] is True
    assert detail["device_token_set"] is True
    bedroom = next(item for item in listed if item["id"] == "bedroom")
    assert bedroom["ota_secret_set"] is False
    assert bedroom["device_token_set"] is False


def test_detail_includes_revoked(client):
    response = client.get("/api/devices/attic", headers=owner_headers(client))

    assert response.status_code == 200
    assert response.json()["revoked"] is True


@pytest.mark.parametrize("device_id", ["gone", "missing"])
def test_detail_is_404_for_holders(client, device_id):
    _grant(client, "device.view")

    for headers in (owner_headers(client), _kid_headers(client)):
        response = client.get(f"/api/devices/{device_id}", headers=headers)
        assert response.status_code == 404


@pytest.mark.parametrize("device_id", ["bedroom", "gone", "missing"])
def test_detail_is_403_for_non_holders(client, device_id):
    _grant(client, "device.view", "kitchen")
    _grant(client, "device.control", "bedroom")

    response = client.get(f"/api/devices/{device_id}", headers=_kid_headers(client))

    assert response.status_code == 403


def test_detail_with_a_per_device_grant(client):
    _grant(client, "device.view", "kitchen")

    response = client.get("/api/devices/kitchen", headers=_kid_headers(client))

    assert response.status_code == 200
    assert response.json()["id"] == "kitchen"


FULL_STATUS = {
    "online": True,
    "player": "playing",
    "volume": 0.4,
    "muted": False,
    "slug": "boop/zelda",
    "pos": 2,
    "battery": 81,
    "rssi": -63,
    "uptime": 5321,
    "commands": ["resume", "pause"],
}


@pytest.fixture
def mqtt(client):
    stub = StubMqtt()
    client.app.state.mqtt = stub
    return stub


def test_status_is_null_until_the_box_reports(client, mqtt):
    headers = owner_headers(client)
    listed = client.get("/api/devices", headers=headers).json()["items"]
    detail = client.get("/api/devices/kitchen", headers=headers).json()
    assert [item["status"] for item in listed] == [None, None, None]
    assert detail["status"] is None


def test_status_on_list_and_detail(client, mqtt):
    mqtt.report("kitchen", **FULL_STATUS)
    headers = owner_headers(client)

    listed = client.get("/api/devices", headers=headers).json()["items"]
    detail = client.get("/api/devices/kitchen", headers=headers).json()

    expected = {**FULL_STATUS, "reported_at": T}
    assert {item["id"]: item["status"] for item in listed} == {
        "attic": None,
        "bedroom": None,
        "kitchen": expected,
    }
    assert detail["status"] == expected


def test_status_after_the_last_will(client, mqtt):
    mqtt.report("kitchen", **FULL_STATUS)
    mqtt.report("kitchen", online=False)
    mqtt.report("bedroom", online=False)
    headers = owner_headers(client)

    kitchen = client.get("/api/devices/kitchen", headers=headers).json()["status"]
    bedroom = client.get("/api/devices/bedroom", headers=headers).json()["status"]

    assert kitchen == {**FULL_STATUS, "online": False, "reported_at": T}
    assert bedroom == {
        "online": False,
        "player": None,
        "volume": None,
        "muted": None,
        "slug": None,
        "pos": None,
        "battery": None,
        "rssi": None,
        "uptime": None,
        "commands": [],
        "reported_at": T,
    }
