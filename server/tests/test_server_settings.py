"""The server_settings.manage permission and /api/server-settings."""

import pytest

from app.auth.passwords import _hasher
from tests.conftest import (
    T,
    add_identity,
    add_user,
    login,
    owner_headers,
    query,
    run_sql,
)

KID_PASSWORD = "kid-password-123"


@pytest.fixture
def client(client):
    client.headers.update(owner_headers(client))
    add_user(client.db_path, 2, "Kid")
    add_identity(client.db_path, 2, "kid", secret_hash=_hasher.hash(KID_PASSWORD))
    return client


def _kid_headers(client) -> dict[str, str]:
    token = login(client, "kid", KID_PASSWORD).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def _grant_kid(client, permission: str) -> None:
    run_sql(
        client.db_path,
        "INSERT INTO user_permissions (user_id, permission_id, granted_at) "
        "VALUES (2, ?, ?)",
        (permission, T),
    )


def _entry(client, key: str) -> dict:
    return next(e for e in client.get("/api/server-settings").json() if e["key"] == key)


ROUTES = [
    ("get", "/api/server-settings", None),
    ("put", "/api/server-settings/invites.expiry_days", {"value": 5}),
    ("delete", "/api/server-settings/invites.expiry_days", None),
]


def test_catalog_row_is_seeded(client):
    assert query(
        client.db_path,
        "SELECT scope, description FROM permissions WHERE id = ?",
        ("server_settings.manage",),
    ) == [("global", "edit server settings")]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
def test_requires_login(client, method, path, body):
    client.headers.pop("Authorization")
    kwargs = {"json": body} if body else {}

    assert getattr(client, method)(path, **kwargs).status_code == 401


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
def test_requires_server_settings_manage(client, method, path, body):
    _grant_kid(client, "users.manage")
    kwargs = {"json": body} if body else {}

    response = getattr(client, method)(path, headers=_kid_headers(client), **kwargs)

    assert response.status_code == 403


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
def test_granted_user_passes(client, method, path, body):
    _grant_kid(client, "server_settings.manage")
    kwargs = {"json": body} if body else {}

    response = getattr(client, method)(path, headers=_kid_headers(client), **kwargs)

    assert response.status_code == 200


def test_list_shape(client):
    response = client.get("/api/server-settings")

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    entries = response.json()
    assert [e["key"] for e in entries] == sorted(e["key"] for e in entries)
    assert _entry(client, "auth.lockout_minutes") == {
        "key": "auth.lockout_minutes",
        "kind": "integer",
        "value": 15,
        "default": 15,
        "is_default": True,
        "minimum": 1,
        "maximum": 1440,
        "min_length": 0,
        "max_length": None,
        "choices": [],
        "secret": False,
        "is_set": True,
        "env_name": "BOOPBOX_AUTH_LOCKOUT_MINUTES",
        "overridden_by_env": False,
        "editable": True,
        "restart_required": False,
    }


def test_put_returns_the_updated_entry(client):
    response = client.put(
        "/api/server-settings/streaming.mode", json={"value": "redirect"}
    )

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json()["value"] == "redirect"
    assert response.json()["is_default"] is False
    assert _entry(client, "streaming.mode")["value"] == "redirect"


def test_put_records_the_actor(client):
    client.put("/api/server-settings/invites.expiry_days", json={"value": 5})

    assert query(
        client.db_path,
        "SELECT updated_by FROM settings WHERE key = 'invites.expiry_days'",
    ) == [(1,)]


@pytest.mark.parametrize("key", ["boops.retention_days", "auth.history_retention_days"])
def test_retention_zero_is_accepted(client, key):
    response = client.put(f"/api/server-settings/{key}", json={"value": 0})

    assert response.status_code == 200
    assert response.json()["value"] == 0


@pytest.mark.parametrize("value", [0, "5", None, True])
def test_invalid_value_is_422_on_value(client, value):
    response = client.put(
        "/api/server-settings/invites.expiry_days", json={"value": value}
    )

    assert response.status_code == 422
    assert response.json()["code"] == "invalid_request"
    assert response.json()["field"] == "value"


def test_missing_value_is_422(client):
    response = client.put("/api/server-settings/invites.expiry_days", json={})

    assert response.status_code == 422


@pytest.mark.parametrize("method", ["put", "delete"])
def test_unknown_key_is_404(client, method):
    kwargs = {"json": {"value": "x"}} if method == "put" else {}

    response = getattr(client, method)("/api/server-settings/keyring.canary", **kwargs)

    assert response.status_code == 404


def test_secret_round_trip_never_returns_the_value(client):
    response = client.put(
        "/api/server-settings/mqtt.password", json={"value": "hunter2"}
    )

    assert response.status_code == 200
    assert response.json()["value"] is None
    assert response.json()["is_set"] is True
    listing = client.get("/api/server-settings")
    assert "hunter2" not in listing.text
    assert _entry(client, "mqtt.password")["is_set"] is True

    reset = client.delete("/api/server-settings/mqtt.password")
    assert reset.json()["is_set"] is False


def test_env_overridden_key_is_422_naming_the_variable(client):
    response = client.put("/api/server-settings/mqtt.port", json={"value": 1883})

    assert response.status_code == 422
    assert response.json()["field"] == "value"
    assert "BOOPBOX_MQTT_PORT" in response.json()["message"]


def test_reset_of_a_locked_key_is_422_without_a_field(client):
    response = client.delete("/api/server-settings/secrets.stream")

    assert response.status_code == 422
    assert "field" not in response.json()


def test_reset_returns_the_default(client):
    client.put("/api/server-settings/invites.expiry_days", json={"value": 5})

    response = client.delete("/api/server-settings/invites.expiry_days")

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json()["value"] == 3
    assert response.json()["is_default"] is True


def test_mqtt_entries_need_a_restart(client):
    entries = client.get("/api/server-settings").json()

    for entry in entries:
        assert entry["restart_required"] is entry["key"].startswith("mqtt.")
