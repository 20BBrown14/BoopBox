import pytest

from app.db import permissions
from tests.conftest import T, add_device, add_user, query, run_sql

NOW = "2026-11-20T09:30:00.000Z"
ADMIN = 2
KID = 3


@pytest.fixture
def db_path(env, services):
    add_user(env.db_path, ADMIN, "Admin")
    add_user(env.db_path, KID, "Kid")
    add_device(env.db_path, "kitchen")
    add_device(env.db_path, "bedroom")
    return env.db_path


def _grant(db_path, permission, device_id=None, user_id=KID):
    if device_id is None:
        run_sql(
            db_path,
            "INSERT INTO user_permissions (user_id, permission_id, granted_at, "
            "granted_by) VALUES (?, ?, ?, 1)",
            (user_id, permission, T),
        )
    else:
        run_sql(
            db_path,
            "INSERT INTO user_device_permissions (user_id, device_id, "
            "permission_id, granted_at, granted_by) VALUES (?, ?, ?, ?, 1)",
            (user_id, device_id, permission, T),
        )


def _global_rows(db_path, user_id=KID):
    return query(
        db_path,
        "SELECT permission_id, granted_at, granted_by FROM user_permissions "
        "WHERE user_id = ? ORDER BY permission_id",
        (user_id,),
    )


def _device_rows(db_path, user_id=KID):
    return query(
        db_path,
        "SELECT device_id, permission_id, granted_at, granted_by "
        "FROM user_device_permissions WHERE user_id = ? "
        "ORDER BY device_id, permission_id",
        (user_id,),
    )


async def _replace(services, global_ids, devices, user_id=KID):
    async with services.db.write() as conn:
        await permissions.replace_grants(conn, user_id, global_ids, devices, ADMIN, NOW)


async def test_adds_removes_and_keeps_in_one_call(services, db_path):
    _grant(db_path, "users.manage")
    _grant(db_path, "ota.manage")
    _grant(db_path, "device.view", "kitchen")
    _grant(db_path, "device.control", "kitchen")

    await _replace(
        services,
        {"users.manage", "mappings.edit"},
        {"kitchen": {"device.view"}, "bedroom": {"device.control"}},
    )

    assert _global_rows(db_path) == [
        ("mappings.edit", NOW, ADMIN),
        ("users.manage", T, 1),
    ]
    assert _device_rows(db_path) == [
        ("bedroom", "device.control", NOW, ADMIN),
        ("kitchen", "device.view", T, 1),
    ]


async def test_an_empty_set_removes_everything(services, db_path):
    _grant(db_path, "users.manage")
    _grant(db_path, "device.view", "kitchen")

    await _replace(services, set(), {})

    assert _global_rows(db_path) == []
    assert _device_rows(db_path) == []


async def test_the_same_set_changes_nothing(services, db_path):
    _grant(db_path, "users.manage")
    _grant(db_path, "device.view", "kitchen")

    await _replace(services, {"users.manage"}, {"kitchen": {"device.view"}})

    assert _global_rows(db_path) == [("users.manage", T, 1)]
    assert _device_rows(db_path) == [("kitchen", "device.view", T, 1)]


async def test_global_and_device_grants_are_independent(services, db_path):
    _grant(db_path, "device.view")
    _grant(db_path, "device.view", "kitchen")

    await _replace(services, set(), {"kitchen": {"device.view"}})
    assert _global_rows(db_path) == []
    assert _device_rows(db_path) == [("kitchen", "device.view", T, 1)]

    await _replace(services, {"device.view"}, {})
    assert _global_rows(db_path) == [("device.view", NOW, ADMIN)]
    assert _device_rows(db_path) == []


async def test_a_permission_moves_between_devices(services, db_path):
    _grant(db_path, "device.view", "kitchen")

    await _replace(services, set(), {"bedroom": {"device.view"}})

    assert _device_rows(db_path) == [("bedroom", "device.view", NOW, ADMIN)]


async def test_an_empty_device_entry_grants_nothing(services, db_path):
    _grant(db_path, "device.view", "kitchen")

    await _replace(services, set(), {"kitchen": set()})

    assert _device_rows(db_path) == []


async def test_other_users_are_untouched(services, db_path):
    _grant(db_path, "users.manage", user_id=ADMIN)
    _grant(db_path, "device.view", "kitchen", user_id=ADMIN)

    await _replace(services, {"ota.manage"}, {"bedroom": {"device.view"}})

    assert _global_rows(db_path, ADMIN) == [("users.manage", T, 1)]
    assert _device_rows(db_path, ADMIN) == [("kitchen", "device.view", T, 1)]


async def test_grants_on_a_deleted_device_are_left_alone(services, db_path):
    add_device(db_path, "attic", deleted=True)
    _grant(db_path, "device.view", "attic")

    await _replace(services, set(), {})

    assert _device_rows(db_path) == [("attic", "device.view", T, 1)]


async def test_list_grants_reads_back_the_new_set(services, db_path):
    _grant(db_path, "ota.manage")

    await _replace(services, {"users.manage"}, {"kitchen": {"device.view"}})

    async with services.db.read() as conn:
        grants = await permissions.list_grants(conn, KID)
    assert grants == permissions.Grants(
        global_ids={"users.manage"}, devices={"kitchen": {"device.view"}}
    )
