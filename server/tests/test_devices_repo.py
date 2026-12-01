import pytest

from app.db import devices
from tests.conftest import T, add_device, add_user, run_sql

KID = 2
OTHER = 3
SEEN = "2026-11-20T09:30:00.000Z"


@pytest.fixture
def db_path(env, services):
    add_user(env.db_path, KID, "Kid")
    add_user(env.db_path, OTHER, "Other")
    return env.db_path


def _grant(db_path, user_id, device_id, permission="device.view"):
    run_sql(
        db_path,
        "INSERT INTO user_device_permissions (user_id, device_id, "
        "permission_id, granted_at, granted_by) VALUES (?, ?, ?, ?, 1)",
        (user_id, device_id, permission, T),
    )


async def _all(services, *, limit=100, offset=0):
    async with services.db.read() as conn:
        page = await devices.list_all(conn, limit=limit, offset=offset)
        return [device.id for device in page], await devices.count_all(conn)


async def _for(services, user_id, *, limit=100, offset=0):
    async with services.db.read() as conn:
        page = await devices.list_for_user(conn, user_id, limit=limit, offset=offset)
        total = await devices.count_for_user(conn, user_id)
        return [device.id for device in page], total


async def _get(services, device_id):
    async with services.db.read() as conn:
        return await devices.get_summary(conn, device_id)


async def test_summary_has_flags_not_hashes(services, db_path):
    add_device(db_path, "kitchen", ota_secret="s" * 32, api_token="t" * 32)
    run_sql(
        db_path,
        "UPDATE devices SET friendly_name = 'Kitchen', mqtt_account = 'boop', "
        "last_seen_at = ?, firmware_version = '1.2.3' WHERE id = 'kitchen'",
        (SEEN,),
    )
    add_device(db_path, "hall", revoked=True)

    assert await _get(services, "kitchen") == devices.DeviceSummary(
        id="kitchen",
        friendly_name="Kitchen",
        mqtt_account="boop",
        revoked=False,
        last_seen_at=SEEN,
        firmware_version="1.2.3",
        ota_secret_set=True,
        device_token_set=True,
        created_at=T,
        updated_at=T,
    )
    hall = await _get(services, "hall")
    assert hall is not None
    assert hall.revoked is True
    assert hall.ota_secret_set is False
    assert hall.device_token_set is False


async def test_lists_are_by_id_and_include_revoked(services, db_path):
    add_device(db_path, "kitchen")
    add_device(db_path, "attic", revoked=True)
    add_device(db_path, "bedroom")

    assert await _all(services) == (["attic", "bedroom", "kitchen"], 3)


async def test_pages_keep_the_full_total(services, db_path):
    for device_id in ("a", "b", "c"):
        add_device(db_path, device_id)
        _grant(db_path, KID, device_id)

    assert await _all(services, limit=2) == (["a", "b"], 3)
    assert await _all(services, limit=2, offset=2) == (["c"], 3)
    assert await _for(services, KID, limit=1, offset=1) == (["b"], 3)


async def test_user_sees_only_devices_with_a_view_grant(services, db_path):
    add_device(db_path, "kitchen")
    add_device(db_path, "bedroom")
    add_device(db_path, "attic", revoked=True)
    add_device(db_path, "hall")
    _grant(db_path, KID, "kitchen")
    _grant(db_path, KID, "kitchen", "device.control")
    _grant(db_path, KID, "attic")
    _grant(db_path, KID, "hall", "device.control")
    _grant(db_path, OTHER, "bedroom")

    assert await _for(services, KID) == (["attic", "kitchen"], 2)
    assert await _for(services, OTHER) == (["bedroom"], 1)


async def test_global_view_is_not_considered(services, db_path):
    add_device(db_path, "kitchen")
    run_sql(
        db_path,
        "INSERT INTO user_permissions (user_id, permission_id, granted_at, "
        "granted_by) VALUES (?, 'device.view', ?, 1)",
        (KID, T),
    )

    assert await _for(services, KID) == ([], 0)


async def test_deleted_devices_are_excluded(services, db_path):
    add_device(db_path, "kitchen")
    add_device(db_path, "gone", deleted=True)
    _grant(db_path, KID, "gone")

    assert await _all(services) == (["kitchen"], 1)
    assert await _for(services, KID) == ([], 0)
    assert await _get(services, "gone") is None
    assert await _get(services, "missing") is None
