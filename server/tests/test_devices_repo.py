import pytest
from sqlalchemy.exc import IntegrityError

from app.db import devices
from app.db.sorting import Sort
from app.devices import device_id_problem, new_device_secret
from app.security import hash_secret
from tests.conftest import T, add_device, add_mapping, add_user, query, run_sql

KID = 2
OTHER = 3
ADMIN = OTHER
SEEN = "2026-11-20T09:30:00.000Z"
NOW = "2026-11-21T10:00:00.000Z"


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


async def _all(services, *, limit=100, offset=0, sort=None):
    async with services.db.read() as conn:
        page = await devices.list_all(
            conn, limit=limit, offset=offset, sort=sort or Sort()
        )
        return [device.id for device in page], await devices.count_all(conn)


async def _for(services, user_id, *, limit=100, offset=0, sort=None):
    async with services.db.read() as conn:
        page = await devices.list_for_user(
            conn, user_id, limit=limit, offset=offset, sort=sort or Sort()
        )
        total = await devices.count_for_user(conn, user_id)
        return [device.id for device in page], total


def _set(db_path, device_id, *, name=None, seen=None):
    run_sql(
        db_path,
        "UPDATE devices SET friendly_name = ?, last_seen_at = ? WHERE id = ?",
        (name, seen, device_id),
    )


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


async def test_sort_by_name_falls_back_to_id_and_ignores_case(services, db_path):
    for device_id, name in [
        ("a-zed", None),
        ("b-kitchen", "kitchen"),
        ("c-hall", "Hall"),
        ("d-attic", "Attic"),
        ("e-hall", "HALL"),
    ]:
        add_device(db_path, device_id)
        _set(db_path, device_id, name=name)

    by_name = await _all(services, sort=Sort("name"))
    assert by_name == (["a-zed", "d-attic", "c-hall", "e-hall", "b-kitchen"], 5)
    by_name_desc = await _all(services, sort=Sort("name", descending=True))
    assert by_name_desc == (["b-kitchen", "e-hall", "c-hall", "d-attic", "a-zed"], 5)


async def test_sort_by_id_descending(services, db_path):
    for device_id in ("b", "a", "c"):
        add_device(db_path, device_id)

    assert await _all(services, sort=Sort("id", descending=True)) == (
        ["c", "b", "a"],
        3,
    )


async def test_sort_by_last_seen_puts_never_last(services, db_path):
    for device_id, seen in [("a", NOW), ("b", None), ("c", SEEN), ("d", None)]:
        add_device(db_path, device_id)
        _set(db_path, device_id, seen=seen)

    assert await _all(services, sort=Sort("last_seen_at")) == (["c", "a", "b", "d"], 4)
    assert await _all(services, sort=Sort("last_seen_at", descending=True)) == (
        ["a", "c", "d", "b"],
        4,
    )


async def test_visible_list_sorts_within_the_grants(services, db_path):
    for device_id, seen in [("a", NOW), ("b", NOW), ("c", SEEN), ("d", None)]:
        add_device(db_path, device_id)
        _set(db_path, device_id, seen=seen)
    for device_id in ("a", "c", "d"):
        _grant(db_path, KID, device_id)
    _grant(db_path, OTHER, "b")
    _grant(db_path, KID, "b", "device.control")
    recent_first = Sort("last_seen_at", descending=True)

    assert await _for(services, KID, sort=recent_first) == (["a", "c", "d"], 3)
    assert await _for(services, KID, limit=1, offset=1, sort=recent_first) == (
        ["c"],
        3,
    )
    assert await _for(services, OTHER, sort=recent_first) == (["b"], 1)


# Column order of _row.
OTA, TOKEN, UPDATED, DELETED = 3, 4, slice(9, 11), slice(11, 13)
TELEMETRY = slice(5, 7)


def _row(db_path, device_id):
    return query(
        db_path,
        "SELECT friendly_name, mqtt_account, revoked, ota_secret_hash, "
        "device_token_hash, last_seen_at, firmware_version, created_at, "
        "created_by, updated_at, updated_by, deleted_at, deleted_by "
        "FROM devices WHERE id = ?",
        (device_id,),
    )[0]


async def _create(services, device_id, **fields):
    args = {
        "friendly_name": None,
        "mqtt_account": None,
        "ota_hash": None,
        "token_hash": None,
        **fields,
    }
    async with services.db.write() as conn:
        await devices.create(conn, device_id, **args, actor=ADMIN, now=NOW)


async def _update(services, device_id, **changes):
    async with services.db.write() as conn:
        await devices.update_device(
            conn, device_id, devices.DeviceChanges(**changes), ADMIN, NOW
        )


@pytest.mark.parametrize("value", ["a", "boop-kitchen_2", "x" * 32])
def test_device_id_accepts(value):
    assert device_id_problem(value) is None


@pytest.mark.parametrize(
    "value", ["", "x" * 33, "Kitchen", "boop.kitchen", "a b", "a\n"]
)
def test_device_id_rejects(value):
    assert device_id_problem(value) is not None


def test_all_is_reserved_for_the_broadcast_topic():
    assert device_id_problem("all") == "'all' is reserved"
    assert device_id_problem("all-1") is None


def test_new_device_secrets_are_long_and_distinct():
    first, second = new_device_secret(), new_device_secret()
    assert first != second
    assert len(first) >= 43


async def test_create_stores_the_given_fields(services, db_path):
    await _create(
        services,
        "kitchen",
        friendly_name="Kitchen",
        mqtt_account="boop",
        ota_hash=hash_secret("ota"),
        token_hash=hash_secret("token"),
    )

    assert _row(db_path, "kitchen") == (
        "Kitchen",
        "boop",
        0,
        hash_secret("ota"),
        hash_secret("token"),
        None,
        None,
        NOW,
        ADMIN,
        NOW,
        ADMIN,
        None,
        None,
    )


@pytest.mark.parametrize("deleted", [False, True])
async def test_create_conflicts_on_a_taken_id(services, db_path, deleted):
    add_device(db_path, "kitchen", deleted=deleted)

    with pytest.raises(devices.DeviceIdTaken):
        await _create(services, "kitchen")


async def test_create_lets_other_integrity_errors_through(services, db_path):
    with pytest.raises(IntegrityError):
        await _create(services, "kitchen", friendly_name="x" * 65)


async def test_update_applies_only_given_fields(services, db_path):
    await _create(services, "kitchen", friendly_name="Kitchen", mqtt_account="boop")

    await _update(services, "kitchen", friendly_name="Big kitchen")

    assert _row(db_path, "kitchen")[:3] == ("Big kitchen", "boop", 0)


async def test_update_clears_text_and_revokes(services, db_path):
    await _create(services, "kitchen", friendly_name="Kitchen", mqtt_account="boop")

    await _update(services, "kitchen", mqtt_account="", revoked=True)
    assert _row(db_path, "kitchen")[:3] == ("Kitchen", None, 1)

    await _update(services, "kitchen", revoked=False)
    assert _row(db_path, "kitchen")[2] == 0


async def test_update_stamps_only_on_a_real_change(services, db_path):
    add_device(db_path, "kitchen")
    run_sql(db_path, "UPDATE devices SET friendly_name = 'Kitchen'")

    await _update(services, "kitchen", friendly_name="Kitchen", revoked=False)
    assert _row(db_path, "kitchen")[UPDATED] == (T, None)

    await _update(services, "kitchen", friendly_name="Hall")
    assert _row(db_path, "kitchen")[UPDATED] == (NOW, ADMIN)


async def test_update_leaves_deleted_devices_alone(services, db_path):
    add_device(db_path, "gone", deleted=True)

    await _update(services, "gone", friendly_name="Back")

    assert _row(db_path, "gone")[0] is None


async def test_soft_delete_stamps_and_drops_progress(services, db_path):
    add_device(db_path, "kitchen")
    add_device(db_path, "bedroom")
    add_mapping(db_path, 1, "songs")
    for device_id in ("kitchen", "bedroom"):
        run_sql(
            db_path,
            "INSERT INTO playback_progress (mapping_id, device_id, queue, "
            "created_at, last_played_at) VALUES (1, ?, '[]', ?, ?)",
            (device_id, T, T),
        )
    _grant(db_path, KID, "kitchen")

    async with services.db.write() as conn:
        await devices.soft_delete(conn, "kitchen", ADMIN, NOW)

    assert _row(db_path, "kitchen")[DELETED] == (NOW, ADMIN)
    assert query(db_path, "SELECT device_id FROM playback_progress") == [("bedroom",)]
    assert query(
        db_path,
        "SELECT device_id FROM user_device_permissions WHERE user_id = ?",
        (KID,),
    ) == [("kitchen",)]


async def test_soft_delete_twice_keeps_the_first_stamp(services, db_path):
    add_device(db_path, "gone", deleted=True)

    async with services.db.write() as conn:
        await devices.soft_delete(conn, "gone", ADMIN, NOW)

    assert _row(db_path, "gone")[DELETED] == (T, None)


@pytest.mark.parametrize(
    ("setter", "changed", "kept"),
    [("set_ota_secret_hash", OTA, TOKEN), ("set_device_token_hash", TOKEN, OTA)],
)
@pytest.mark.parametrize("revoked", [False, True])
async def test_rekey_changes_the_hash_and_stamps(
    services, db_path, setter, changed, kept, revoked
):
    add_device(db_path, "kitchen", ota_secret="old", api_token="old", revoked=revoked)

    async with services.db.write() as conn:
        await getattr(devices, setter)(conn, "kitchen", hash_secret("new"), ADMIN, NOW)

    row = _row(db_path, "kitchen")
    assert row[changed] == hash_secret("new")
    assert row[kept] == hash_secret("old")
    assert row[UPDATED] == (NOW, ADMIN)


async def test_rekey_skips_deleted_devices(services, db_path):
    add_device(db_path, "gone", ota_secret="old", deleted=True)

    async with services.db.write() as conn:
        await devices.set_ota_secret_hash(conn, "gone", hash_secret("new"), ADMIN, NOW)

    assert _row(db_path, "gone")[OTA] == hash_secret("old")


async def test_writes_never_touch_telemetry(services, db_path):
    add_device(db_path, "kitchen")
    run_sql(
        db_path,
        "UPDATE devices SET last_seen_at = ?, firmware_version = '1.0.0'",
        (SEEN,),
    )

    await _update(services, "kitchen", friendly_name="Kitchen", revoked=True)
    async with services.db.write() as conn:
        await devices.set_ota_secret_hash(conn, "kitchen", hash_secret("a"), ADMIN, NOW)
        await devices.set_device_token_hash(
            conn, "kitchen", hash_secret("b"), ADMIN, NOW
        )
        await devices.soft_delete(conn, "kitchen", ADMIN, NOW)

    assert _row(db_path, "kitchen")[TELEMETRY] == (SEEN, "1.0.0")
