"""SettingsStore describe, put and reset."""

import json

import pytest

from app.crypto import setting_aad
from app.settings import REGISTRY, SettingError
from tests.conftest import add_user, query

ACTOR = 2


@pytest.fixture
async def store(services, env):
    add_user(env.db_path, ACTOR, "Admin")
    return services.settings


def _row(db_path: str, key: str):
    rows = query(
        db_path,
        "SELECT value, encrypted, updated_by FROM settings WHERE key = ?",
        (key,),
    )
    return rows[0] if rows else None


async def _info(store, key: str):
    return next(i for i in await store.describe() if i.key == key)


async def test_describe_covers_the_registry_by_key(store):
    infos = await store.describe()

    assert [i.key for i in infos] == sorted(REGISTRY)
    assert "keyring.canary" not in [i.key for i in infos]


async def test_describe_a_default(store):
    info = await _info(store, "auth.lockout_minutes")

    assert info.value == 15
    assert info.default == 15
    assert info.is_default is True
    assert (info.minimum, info.maximum) == (1, 1440)
    assert info.is_set is True
    assert info.env_name == "BOOPBOX_AUTH_LOCKOUT_MINUTES"
    assert info.overridden_by_env is False
    assert info.editable is True
    assert info.restart_required is False


async def test_put_writes_and_snapshot_reflects_it(store, env):
    info = await store.put("auth.lockout_minutes", 30, ACTOR)

    assert info.value == 30
    assert info.is_default is False
    assert await store.get("auth.lockout_minutes") == 30
    assert _row(env.db_path, "auth.lockout_minutes") == ("30", 0, ACTOR)


async def test_put_validates(store, env):
    with pytest.raises(SettingError):
        await store.put("auth.lockout_minutes", 0, ACTOR)
    with pytest.raises(SettingError):
        await store.put("streaming.mode", "nope", ACTOR)

    assert _row(env.db_path, "auth.lockout_minutes") is None


async def test_put_trims_strings(store):
    assert (await store.put("mqtt.host", "  broker  ", ACTOR)).value == "broker"


async def test_unknown_key(store):
    with pytest.raises(KeyError):
        await store.put("keyring.canary", "x", ACTOR)
    with pytest.raises(KeyError):
        await store.reset("not.a.setting", ACTOR)


async def test_secret_is_stored_encrypted_and_never_described(store, services, env):
    info = await store.put("mqtt.password", "hunter2", ACTOR)

    assert info.value is None
    assert info.default is None
    assert info.is_set is True
    value, encrypted, _ = _row(env.db_path, "mqtt.password")
    assert encrypted == 1
    assert "hunter2" not in value
    plain = services.keyring.decrypt(value, setting_aad("mqtt.password"))
    assert json.loads(plain) == "hunter2"
    assert await store.get("mqtt.password") == "hunter2"
    assert all("hunter2" not in repr(i) for i in await store.describe())


async def test_empty_secret_is_not_set(store):
    assert (await _info(store, "mqtt.password")).is_set is False

    assert (await store.put("mqtt.password", "", ACTOR)).is_set is False


async def test_env_overridden_key_is_refused(store):
    info = await _info(store, "mqtt.port")
    assert info.overridden_by_env is True
    assert info.editable is False
    assert info.restart_required is True

    with pytest.raises(SettingError, match="BOOPBOX_MQTT_PORT"):
        await store.put("mqtt.port", 1883, ACTOR)
    with pytest.raises(SettingError, match="BOOPBOX_MQTT_PORT"):
        await store.reset("mqtt.port", ACTOR)


@pytest.mark.parametrize("key", ["secrets.stream", "secrets.auth_token"])
async def test_generated_secrets_are_refused(store, key):
    info = await _info(store, key)
    assert info.editable is False
    assert info.is_set is True

    with pytest.raises(SettingError, match="Generated"):
        await store.put(key, "x" * 40, ACTOR)
    with pytest.raises(SettingError, match="Generated"):
        await store.reset(key, ACTOR)


async def test_reset_falls_back_to_the_default(store, env):
    await store.put("invites.expiry_days", 7, ACTOR)

    info = await store.reset("invites.expiry_days", ACTOR)

    assert info.value == 3
    assert info.is_default is True
    assert _row(env.db_path, "invites.expiry_days") is None
    assert await store.get("invites.expiry_days") == 3


async def test_reset_without_a_row_is_a_no_op(store):
    assert (await store.reset("invites.expiry_days", ACTOR)).is_default is True


async def test_backup_directory_is_created_and_left_clean(store, tmp_path):
    target = tmp_path / "a" / "b"

    info = await store.put("backup.directory", str(target), ACTOR)

    assert info.value == str(target)
    assert target.is_dir()
    assert list(target.iterdir()) == []


async def test_unwritable_backup_directory_is_refused(store, env, tmp_path):
    blocker = tmp_path / "a-file"
    blocker.write_text("")

    with pytest.raises(SettingError, match="can't write"):
        await store.put("backup.directory", str(blocker / "backups"), ACTOR)

    assert _row(env.db_path, "backup.directory") is None


async def test_empty_backup_directory_is_refused(store):
    with pytest.raises(SettingError):
        await store.put("backup.directory", "  ", ACTOR)


async def test_value_too_long_to_store_is_refused(store, env):
    pem = "\n" * 9000

    with pytest.raises(SettingError, match="too long to store"):
        await store.put("mqtt.tls_ca", "x" + pem + "x", ACTOR)

    assert _row(env.db_path, "mqtt.tls_ca") is None
