"""GET /api/permissions."""

import pytest

from app.auth.passwords import _hasher
from app.permissions import CATALOG
from tests.conftest import (
    T,
    add_device,
    add_identity,
    add_user,
    login,
    owner_headers,
    run_sql,
)

KID_PASSWORD = "kid-password-123"


@pytest.fixture
def client(client):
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


def _name(client, device_id: str, name: str) -> None:
    run_sql(
        client.db_path,
        "UPDATE devices SET friendly_name = ? WHERE id = ?",
        (name, device_id),
    )


def test_requires_login(client):
    assert client.get("/api/permissions").status_code == 401


def test_forbidden_without_users_manage(client):
    _grant_kid(client, "devices.manage")
    r = client.get("/api/permissions", headers=_kid_headers(client))
    assert r.status_code == 403
    assert r.json()["code"] == "forbidden"


def test_shape(client):
    add_device(client.db_path, "kitchen")
    _name(client, "kitchen", "Kitchen box")
    add_device(client.db_path, "bedroom", revoked=True)

    r = client.get("/api/permissions", headers=owner_headers(client))

    assert r.status_code == 200
    assert r.json() == {
        "permissions": [
            {"id": perm_id, "scope": scope} for perm_id, (scope, _) in CATALOG.items()
        ],
        "devices": [
            {"id": "bedroom", "friendly_name": None, "revoked": True},
            {"id": "kitchen", "friendly_name": "Kitchen box", "revoked": False},
        ],
    }


def test_deleted_devices_are_left_out(client):
    add_device(client.db_path, "kitchen")
    add_device(client.db_path, "attic", deleted=True)

    body = client.get("/api/permissions", headers=owner_headers(client)).json()

    assert [device["id"] for device in body["devices"]] == ["kitchen"]


def test_lists_devices_the_caller_cant_view(client):
    _grant_kid(client, "users.manage")
    add_device(client.db_path, "kitchen")

    r = client.get("/api/permissions", headers=_kid_headers(client))

    assert r.status_code == 200
    assert [device["id"] for device in r.json()["devices"]] == ["kitchen"]
