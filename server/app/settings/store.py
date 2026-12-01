"""Effective setting values: environment, then database row, then default."""

import asyncio
import json
import logging
import secrets
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.config import RESERVED_ENV_NAMES
from app.crypto import DecryptError, Keyring, setting_aad
from app.db import settings as rows
from app.db.engine import Database
from app.db.timestamps import timestamp
from app.settings.registry import REGISTRY, Setting, SettingError

log = logging.getLogger(__name__)

# The CHECK on settings.value.
STORED_VALUE_MAX = 16384


def parse_env_overrides(raw_env: dict[str, str]) -> dict[str, Any]:
    """Validate every BOOPBOX_* variable that names a setting.

    An empty variable counts as unset. Raises SettingError naming the variable.
    """
    by_env = {s.env_name: s for s in REGISTRY.values()}
    overrides: dict[str, Any] = {}
    for name, raw in raw_env.items():
        setting = by_env.get(name)
        if setting is None:
            if name not in RESERVED_ENV_NAMES:
                log.warning("ignoring unknown environment variable %s", name)
            continue
        if raw == "":
            continue
        overrides[setting.key] = setting.parse_env(raw)
    return overrides


def defaults(db_path: str) -> dict[str, Any]:
    values = {key: s.default for key, s in REGISTRY.items()}
    values["backup.directory"] = str(Path(db_path).resolve().parent / "backups")
    return values


@dataclass(frozen=True)
class SettingInfo:
    key: str
    kind: str
    value: Any
    default: Any
    is_default: bool
    minimum: int | None
    maximum: int | None
    min_length: int
    max_length: int | None
    choices: list[str]
    secret: bool
    is_set: bool
    env_name: str
    overridden_by_env: bool
    editable: bool
    restart_required: bool


def _probe_directory(path: str) -> None:
    try:
        directory = Path(path)
        directory.mkdir(parents=True, exist_ok=True)
        probe = directory / f".boopbox-write-test-{secrets.token_hex(8)}"
        probe.write_bytes(b"")
        probe.unlink()
    except OSError as err:
        raise SettingError(f"can't write to this directory: {err}") from None


class SettingsStore:
    def __init__(
        self,
        db: Database,
        keyring: Keyring,
        *,
        env_overrides: dict[str, Any],
        default_values: dict[str, Any],
    ) -> None:
        self._db = db
        self._keyring = keyring
        self._env = env_overrides
        self._defaults = default_values

    def overridden(self, key: str) -> bool:
        return key in self._env

    def _decode(self, setting: Setting, value: str, encrypted: bool) -> Any:
        if encrypted:
            value = self._keyring.decrypt(value, setting_aad(setting.key))
        elif setting.secret:
            log.warning("secret setting %s is stored unencrypted", setting.key)
        return setting.validate(json.loads(value))

    async def snapshot(self) -> dict[str, Any]:
        """Every setting's effective value. A stored value that no longer
        validates is logged and replaced by its default."""
        async with self._db.read() as conn:
            stored = await rows.all_rows(conn)
        return self._effective(stored)

    def _effective(self, stored: list) -> dict[str, Any]:
        values = dict(self._defaults)
        for row in stored:
            setting = REGISTRY.get(row.key)
            if setting is None:
                continue
            try:
                values[row.key] = self._decode(setting, row.value, bool(row.encrypted))
            except (SettingError, DecryptError, ValueError) as err:
                log.error("setting %s is invalid (%s); using its default", row.key, err)
        values.update(self._env)
        return values

    async def get(self, key: str) -> Any:
        return (await self.snapshot())[key]

    async def describe(self) -> list[SettingInfo]:
        """Every setting, ordered by key. Secret values are never included."""
        async with self._db.read() as conn:
            stored = await rows.all_rows(conn)
        return self._describe(stored, sorted(REGISTRY))

    async def _describe_one(self, key: str) -> SettingInfo:
        async with self._db.read() as conn:
            stored = await rows.all_rows(conn)
        return self._describe(stored, [key])[0]

    def _describe(self, stored: list, keys: list[str]) -> list[SettingInfo]:
        values = self._effective(stored)
        has_row = {row.key for row in stored}
        infos = []
        for key in keys:
            setting = REGISTRY[key]
            overridden = self.overridden(key)
            infos.append(
                SettingInfo(
                    key=key,
                    kind=setting.kind,
                    value=None if setting.secret else values[key],
                    default=None if setting.secret else self._defaults[key],
                    is_default=key not in has_row and not overridden,
                    minimum=setting.minimum,
                    maximum=setting.maximum,
                    min_length=setting.min_length,
                    max_length=setting.max_length,
                    choices=list(setting.choices),
                    secret=setting.secret,
                    is_set=bool(values[key]) if setting.secret else True,
                    env_name=setting.env_name,
                    overridden_by_env=overridden,
                    editable=not overridden and not setting.generated,
                    restart_required=key.startswith("mqtt."),
                )
            )
        return infos

    def _editable(self, key: str) -> Setting:
        """Raises KeyError for an unknown key, SettingError for a locked one."""
        setting = REGISTRY.get(key)
        if setting is None:
            raise KeyError(key)
        if self.overridden(key):
            raise SettingError(
                f"Set by the environment variable {setting.env_name}. Change it "
                "there, or remove it to manage this setting here."
            )
        if setting.generated:
            raise SettingError("Generated by the server; can't be edited.")
        return setting

    async def put(self, key: str, value: Any, actor: int) -> SettingInfo:
        setting = self._editable(key)
        value = setting.validate(value)
        if key == "backup.directory":
            await asyncio.to_thread(_probe_directory, value)
        encoded = json.dumps(value, ensure_ascii=False)
        if setting.secret:
            encoded = self._keyring.encrypt(encoded, setting_aad(key))
        if len(encoded) > STORED_VALUE_MAX:
            raise SettingError("too long to store")
        async with self._db.write() as conn:
            await rows.put(
                conn,
                key,
                encoded,
                encrypted=setting.secret,
                now=timestamp(),
                actor=actor,
            )
        log.info("setting %s changed by user %s", key, actor)
        return await self._describe_one(key)

    async def reset(self, key: str, actor: int) -> SettingInfo:
        self._editable(key)
        async with self._db.write() as conn:
            await rows.delete_row(conn, key)
        log.info("setting %s reset by user %s", key, actor)
        return await self._describe_one(key)

    async def check_stored(self) -> None:
        """Startup check: refuse a stored value that doesn't validate."""
        async with self._db.read() as conn:
            stored = await rows.all_rows(conn)
        for row in stored:
            setting = REGISTRY.get(row.key)
            if setting is None:
                continue
            try:
                self._decode(setting, row.value, bool(row.encrypted))
            except (SettingError, DecryptError, ValueError) as err:
                raise SettingError(f"stored setting {row.key}: {err}") from None

    async def ensure_generated_secrets(self) -> None:
        for setting in REGISTRY.values():
            if not setting.generated or setting.key in self._env:
                continue
            async with self._db.write() as conn:
                if await rows.get(conn, setting.key) is not None:
                    continue
                value = json.dumps(secrets.token_urlsafe(32))
                await rows.put(
                    conn,
                    setting.key,
                    self._keyring.encrypt(value, setting_aad(setting.key)),
                    encrypted=True,
                    now=timestamp(),
                )
                log.info("generated %s", setting.key)
