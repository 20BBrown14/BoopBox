"""GET and PUT /api/users/{id}/permissions."""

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
    query,
    run_sql,
)

KID_PASSWORD = "kid-password-123"
ADMIN_PASSWORD = "admin-password-123"
KID, ADMIN = 2, 3


@pytest.fixture
def client(client):
    add_user(client.db_path, KID, "Kid")
    add_identity(client.db_path, KID, "kid", secret_hash=_hasher.hash(KID_PASSWORD))
    add_user(client.db_path, ADMIN, "Admin")
    add_identity(
        client.db_path, ADMIN, "admin", secret_hash=_hasher.hash(ADMIN_PASSWORD)
    )
    run_sql(
        client.db_path,
        "INSERT INTO user_permissions (user_id, permission_id, granted_at) "
        "VALUES (?, 'users.manage', ?)",
        (ADMIN, T),
    )
    add_device(client.db_path, "kitchen")
    add_device(client.db_path, "bedroom")
    return client


def _headers(client, username: str, password: str) -> dict[str, str]:
    token = login(client, username, password).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def _admin(client):
    return _headers(client, "admin", ADMIN_PASSWORD)


def _put(client, headers, user_id, global_ids=(), devices=None):
    return client.put(
        f"/api/users/{user_id}/permissions",
        headers=headers,
        json={"global": list(global_ids), "devices": devices or {}},
    )


def _rejected(r, field: str | None):
    assert r.status_code == 422, r.json()
    assert r.json()["code"] == "invalid_request"
    assert r.json().get("field") == field


# Access


@pytest.mark.parametrize("method", ["GET", "PUT"])
def test_requires_login(client, method):
    r = client.request(
        method, f"/api/users/{KID}/permissions", json={"global": [], "devices": {}}
    )
    assert r.status_code == 401


@pytest.mark.parametrize("method", ["GET", "PUT"])
def test_forbidden_without_users_manage(client, method):
    r = client.request(
        method,
        f"/api/users/{ADMIN}/permissions",
        headers=_headers(client, "kid", KID_PASSWORD),
        json={"global": [], "devices": {}},
    )
    assert r.status_code == 403


@pytest.mark.parametrize("method", ["GET", "PUT"])
def test_unknown_user_is_404(client, method):
    r = client.request(
        method,
        "/api/users/999/permissions",
        headers=owner_headers(client),
        json={"global": [], "devices": {}},
    )
    assert r.status_code == 404


def test_deleted_user_is_404(client):
    add_user(client.db_path, 4, "Gone", deleted=True)
    r = client.get("/api/users/4/permissions", headers=owner_headers(client))
    assert r.status_code == 404


# GET


def test_get_returns_stored_grants(client):
    run_sql(
        client.db_path,
        "INSERT INTO user_device_permissions "
        "(user_id, device_id, permission_id, granted_at) VALUES (?, 'kitchen', "
        "'device.view', ?)",
        (KID, T),
    )
    r = client.get(f"/api/users/{KID}/permissions", headers=owner_headers(client))
    assert r.json() == {
        "is_owner": False,
        "global": [],
        "devices": {"kitchen": ["device.view"]},
    }


def test_get_on_the_owner_is_the_whole_catalog(client):
    r = client.get("/api/users/1/permissions", headers=owner_headers(client))
    assert r.json() == {"is_owner": True, "global": sorted(CATALOG), "devices": {}}


def test_you_can_read_your_own(client):
    r = client.get(f"/api/users/{ADMIN}/permissions", headers=_admin(client))
    assert r.status_code == 200
    assert r.json()["global"] == ["users.manage"]


# PUT


def test_replace_is_readable_back(client):
    headers = _admin(client)
    r = _put(
        client,
        headers,
        KID,
        ["mappings.edit", "device.view"],
        {"bedroom": ["device.control"]},
    )
    expected = {
        "is_owner": False,
        "global": ["device.view", "mappings.edit"],
        "devices": {"bedroom": ["device.control"]},
    }
    assert r.status_code == 200
    assert r.json() == expected
    assert client.get(f"/api/users/{KID}/permissions", headers=headers).json() == (
        expected
    )


def test_granted_by_is_the_caller(client):
    _put(client, _admin(client), KID, ["mappings.edit"], {"kitchen": ["device.view"]})

    assert query(
        client.db_path,
        "SELECT granted_by FROM user_permissions WHERE user_id = ?",
        (KID,),
    ) == [(ADMIN,)]
    assert query(
        client.db_path,
        "SELECT granted_by FROM user_device_permissions WHERE user_id = ?",
        (KID,),
    ) == [(ADMIN,)]


def test_takes_effect_on_the_next_request(client):
    kid = _headers(client, "kid", KID_PASSWORD)
    assert client.get("/api/users", headers=kid).status_code == 403

    _put(client, owner_headers(client), KID, ["users.manage"])

    assert client.get("/api/users", headers=kid).status_code == 200


# PUT rules


def test_the_owner_cant_be_changed(client):
    _rejected(_put(client, _admin(client), 1, ["mappings.edit"]), None)


def test_you_cant_change_your_own(client):
    _rejected(_put(client, _admin(client), ADMIN, ["mappings.edit"]), None)


def test_unknown_permission_in_global(client):
    _rejected(_put(client, _admin(client), KID, ["nope.never"]), "global")


def test_unknown_permission_on_a_device(client):
    r = _put(client, _admin(client), KID, devices={"kitchen": ["nope.never"]})
    _rejected(r, "devices.kitchen")


def test_device_scope_permission_in_global(client, monkeypatch):
    monkeypatch.setitem(CATALOG, "device.only", ("device", "a device-only test"))
    _rejected(_put(client, _admin(client), KID, ["device.only"]), "global")


def test_global_scope_permission_on_a_device(client):
    r = _put(client, _admin(client), KID, devices={"kitchen": ["users.manage"]})
    _rejected(r, "devices.kitchen")


def test_unknown_device(client):
    r = _put(client, _admin(client), KID, devices={"attic": ["device.view"]})
    _rejected(r, "devices.attic")


def test_deleted_device(client):
    add_device(client.db_path, "attic", deleted=True)
    r = _put(client, _admin(client), KID, devices={"attic": ["device.view"]})
    _rejected(r, "devices.attic")


@pytest.mark.parametrize("perm_id", ["device.control", "device.manage"])
def test_needs_view_without_view(client, perm_id):
    r = _put(client, _admin(client), KID, devices={"kitchen": [perm_id]})
    _rejected(r, "devices.kitchen")
    assert r.json()["message"] == f"{perm_id} needs device.view on the same device"


@pytest.mark.parametrize("perm_id", ["device.control", "device.manage"])
def test_needs_view_with_view_on_the_device(client, perm_id):
    r = _put(
        client,
        _admin(client),
        KID,
        devices={"kitchen": ["device.view", perm_id]},
    )
    assert r.status_code == 200


@pytest.mark.parametrize("perm_id", ["device.control", "device.manage"])
def test_needs_view_with_view_everywhere(client, perm_id):
    r = _put(
        client,
        _admin(client),
        KID,
        ["device.view"],
        {"kitchen": [perm_id]},
    )
    assert r.status_code == 200


def test_device_manage_is_in_the_catalog():
    assert CATALOG["device.manage"] == ("both", "update and administer a box")


def test_rules_run_in_order(client):
    """An unknown permission is reported before an unknown device."""
    r = _put(
        client,
        _admin(client),
        KID,
        devices={"attic": ["device.view"], "kitchen": ["nope.never"]},
    )
    _rejected(r, "devices.kitchen")


def test_a_rejected_put_changes_nothing(client):
    headers = _admin(client)
    _put(client, headers, KID, ["mappings.edit"])

    _put(client, headers, KID, ["ota.manage"], {"attic": ["device.view"]})

    assert client.get(f"/api/users/{KID}/permissions", headers=headers).json() == {
        "is_owner": False,
        "global": ["mappings.edit"],
        "devices": {},
    }
