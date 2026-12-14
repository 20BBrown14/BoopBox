"""/api/devices writes: create, edit, revoke, delete and regenerate secrets."""

import base64

import pytest
from fastapi import Depends
from fastapi.testclient import TestClient

from app.auth import require_device_api
from app.auth.passwords import _hasher
from app.main import create_app
from app.types.device import Device
from tests.conftest import (
    StubMqtt,
    T,
    add_device,
    add_identity,
    add_mapping,
    add_user,
    login,
    owner_headers,
    query,
    run_sql,
)

KID_PASSWORD = "kid-password-123"
FIRMWARE = "/firmware/esp32s3/boopbox-1.0.0.bin"


@pytest.fixture
def client(env):
    app = create_app()

    @app.get("/_test/device")
    async def _device(device: Device = Depends(require_device_api)):  # noqa: B008
        return {"device_id": device.id}

    with TestClient(app) as c:
        c.db_path = env.db_path
        c.headers.update(owner_headers(c))
        add_user(env.db_path, 2, "Kid")
        add_identity(env.db_path, 2, "kid", secret_hash=_hasher.hash(KID_PASSWORD))
        yield c


def _kid_headers(client) -> dict[str, str]:
    token = login(client, "kid", KID_PASSWORD).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def _create(client, **body):
    return client.post("/api/devices", json={"id": "kitchen", **body})


def _api_status(client, device_id, token) -> int:
    return client.get(
        "/_test/device",
        headers={"Authorization": f"Bearer {token}", "X-Device-Id": device_id},
    ).status_code


def _ota_status(client, device_id, secret) -> int:
    """404 once authenticated, since no firmware is on disk."""
    basic = base64.b64encode(f"{device_id}:{secret}".encode()).decode()
    return client.get(FIRMWARE, headers={"Authorization": f"Basic {basic}"}).status_code


def _assert_no_hashes(response) -> None:
    for name in ("ota_secret_hash", "device_token_hash"):
        assert name not in response.text


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("post", "/api/devices"),
        ("patch", "/api/devices/kitchen"),
        ("delete", "/api/devices/kitchen"),
        ("post", "/api/devices/kitchen/ota-secret"),
        ("post", "/api/devices/kitchen/device-token"),
    ],
)
def test_writes_need_devices_manage(client, method, path):
    add_device(client.db_path, "kitchen")
    run_sql(
        client.db_path,
        "INSERT INTO user_permissions (user_id, permission_id, granted_at) "
        "VALUES (2, 'device.view', ?)",
        (T,),
    )
    kwargs = {"json": {"id": "hall"}} if method in ("post", "patch") else {}

    response = getattr(client, method)(path, headers=_kid_headers(client), **kwargs)

    assert response.status_code == 403


def test_create_returns_working_secrets_once(client):
    response = _create(client, friendly_name=" Kitchen ", mqtt_account="boop")

    assert response.status_code == 201
    assert response.headers["cache-control"] == "no-store"
    _assert_no_hashes(response)
    body = response.json()
    assert body["device"]["id"] == "kitchen"
    assert body["device"]["friendly_name"] == "Kitchen"
    assert body["device"]["mqtt_account"] == "boop"
    assert body["device"]["ota_secret_set"] is True
    assert body["device"]["device_token_set"] is True
    assert body["ota_secret"] != body["device_token"]
    assert _ota_status(client, "kitchen", body["ota_secret"]) == 404
    assert _api_status(client, "kitchen", body["device_token"]) == 200
    stored = query(
        client.db_path, "SELECT ota_secret_hash, device_token_hash FROM devices"
    )[0]
    assert body["ota_secret"] not in stored
    assert body["device_token"] not in stored
    for value in stored:
        assert value not in response.text


def test_create_cleans_the_id_but_never_lowercases(client):
    assert _create(client, id=" kitchen ").json()["device"]["id"] == "kitchen"

    response = _create(client, id="Hall")
    assert response.status_code == 422
    assert response.json()["field"] == "id"


@pytest.mark.parametrize("value", [None, "", "   "])
def test_create_stores_blank_text_as_null(client, value):
    device = _create(client, friendly_name=value, mqtt_account=value).json()["device"]

    assert device["friendly_name"] is None
    assert device["mqtt_account"] is None


@pytest.mark.parametrize("field", ["friendly_name", "mqtt_account"])
@pytest.mark.parametrize("value", ["x" * 65, "two\nlines"])
def test_text_limits(client, field, value):
    add_device(client.db_path, "hall")

    created = _create(client, **{field: value})
    patched = client.patch("/api/devices/hall", json={field: value})

    for response in (created, patched):
        assert response.status_code == 422
        assert response.json()["field"] == field


@pytest.mark.parametrize("deleted", [False, True])
def test_create_conflicts_on_a_taken_id(client, deleted):
    add_device(client.db_path, "kitchen", deleted=deleted)

    response = _create(client)

    assert response.status_code == 409
    assert response.json()["field"] == "id"


def test_patch_applies_only_sent_fields(client):
    _create(client, friendly_name="Kitchen", mqtt_account="boop")

    response = client.patch("/api/devices/kitchen", json={"friendly_name": "Hall"})

    assert response.status_code == 200
    _assert_no_hashes(response)
    assert response.json()["friendly_name"] == "Hall"
    assert response.json()["mqtt_account"] == "boop"
    assert response.json()["revoked"] is False


@pytest.mark.parametrize("value", [None, ""])
def test_patch_clears_text(client, value):
    _create(client, friendly_name="Kitchen", mqtt_account="boop")

    response = client.patch("/api/devices/kitchen", json={"mqtt_account": value})

    assert response.json()["mqtt_account"] is None
    assert response.json()["friendly_name"] == "Kitchen"


def test_patch_rejects_a_null_revoked(client):
    add_device(client.db_path, "kitchen")

    response = client.patch("/api/devices/kitchen", json={"revoked": None})

    assert response.status_code == 422


def test_revoking_blocks_both_credentials(client):
    secrets = _create(client).json()

    revoked = client.patch("/api/devices/kitchen", json={"revoked": True})
    assert revoked.json()["revoked"] is True
    assert _ota_status(client, "kitchen", secrets["ota_secret"]) == 403
    assert _api_status(client, "kitchen", secrets["device_token"]) == 403

    client.patch("/api/devices/kitchen", json={"revoked": False})
    assert _ota_status(client, "kitchen", secrets["ota_secret"]) == 404
    assert _api_status(client, "kitchen", secrets["device_token"]) == 200


def test_regenerating_replaces_the_old_secret(client):
    old = _create(client).json()

    ota = client.post("/api/devices/kitchen/ota-secret")
    token = client.post("/api/devices/kitchen/device-token")

    for response in (ota, token):
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert set(response.json()) == {"secret"}
        _assert_no_hashes(response)
    assert _ota_status(client, "kitchen", old["ota_secret"]) == 403
    assert _ota_status(client, "kitchen", ota.json()["secret"]) == 404
    assert _api_status(client, "kitchen", old["device_token"]) == 403
    assert _api_status(client, "kitchen", token.json()["secret"]) == 200


def test_regenerating_works_on_a_revoked_device(client):
    add_device(client.db_path, "kitchen", revoked=True)

    response = client.post("/api/devices/kitchen/ota-secret")

    assert response.status_code == 200


def test_delete_hides_the_device_and_drops_progress(client):
    secrets = _create(client).json()
    add_mapping(client.db_path, 1, "songs")
    run_sql(
        client.db_path,
        "INSERT INTO playback_progress (mapping_id, device_id, queue, "
        "created_at, last_played_at) VALUES (1, 'kitchen', '[]', ?, ?)",
        (T, T),
    )

    assert client.delete("/api/devices/kitchen").status_code == 204

    assert client.get("/api/devices/kitchen").status_code == 404
    assert client.get("/api/devices").json()["total"] == 0
    assert query(client.db_path, "SELECT * FROM playback_progress") == []
    assert _ota_status(client, "kitchen", secrets["ota_secret"]) == 403
    assert _api_status(client, "kitchen", secrets["device_token"]) == 403


def test_delete_clears_the_status(client):
    mqtt = StubMqtt()
    client.app.state.mqtt = mqtt
    _create(client)
    mqtt.report("kitchen", online=True)

    assert client.delete("/api/devices/kitchen").status_code == 204

    assert mqtt.cleared == ["kitchen"]
    assert mqtt.statuses.get("kitchen") is None


@pytest.mark.parametrize("device_id", ["gone", "missing"])
@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("patch", ""),
        ("delete", ""),
        ("post", "/ota-secret"),
        ("post", "/device-token"),
    ],
)
def test_unknown_or_deleted_is_404(client, device_id, method, path):
    add_device(client.db_path, "gone", deleted=True)
    kwargs = {"json": {"friendly_name": "x"}} if method == "patch" else {}

    response = getattr(client, method)(f"/api/devices/{device_id}{path}", **kwargs)

    assert response.status_code == 404
