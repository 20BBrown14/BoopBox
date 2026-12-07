"""Media sources built from `media_sources` rows, keyed by id.

A built source is cached and rebuilt when its row changes. Replaced instances
are closed at shutdown rather than immediately, since a stream may still be
reading from one.
"""

import json
import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass

from app.crypto import DecryptError, Keyring, source_aad
from app.db import sources as rows
from app.db.engine import Database
from app.db.sources import SourceRow
from app.errors import ErrorCode
from app.sources.cache import DbItemCache, ItemCache
from app.types.source import MediaSource, SourceError
from app.validation import clean, length_problem, require, single_line_problem

log = logging.getLogger(__name__)

# (row, decrypted credential or None, parsed settings, item cache) -> MediaSource
SourceBuilder = Callable[[SourceRow, str | None, dict, ItemCache], MediaSource]

SETTINGS_JSON_MAX = 4096


@dataclass(frozen=True)
class SettingField:
    """A string option stored under `key` in `media_sources.settings`."""

    key: str
    max_length: int
    required: bool = False


@dataclass(frozen=True)
class SourceType:
    name: str
    build: SourceBuilder
    settings: tuple[SettingField, ...] = ()
    secret_required: bool = False
    # False hides the type from the API and the UI, as for the test fake.
    selectable: bool = False


_TYPES: dict[str, SourceType] = {}


def register_source_type(source_type: SourceType) -> None:
    _TYPES[source_type.name] = source_type


def source_type(name: str) -> SourceType | None:
    return _TYPES.get(name)


def known_source_types() -> set[str]:
    return set(_TYPES)


def selectable_source_types() -> list[SourceType]:
    """By name, so the API lists them in a stable order."""
    return sorted((t for t in _TYPES.values() if t.selectable), key=lambda t: t.name)


def validate_settings(source_type: SourceType, raw: Mapping[str, str]) -> dict:
    """The cleaned settings for `source_type`. Blank optional values are left
    out. Raises `invalid_request` on `settings.<key>`, or on `settings` when
    the whole object is too long."""
    known = {field.key for field in source_type.settings}
    for key in raw:
        if key not in known:
            require("is not a setting of this source type", f"settings.{key}")
    settings = {}
    for field in source_type.settings:
        where = f"settings.{field.key}"
        value = clean(raw.get(field.key, ""))
        if value == "":
            if field.required:
                require("is required", where)
            continue
        require(single_line_problem(value), where)
        require(length_problem(value, 1, field.max_length), where)
        settings[field.key] = value
    if len(encode_settings(settings)) > SETTINGS_JSON_MAX:
        require(f"must be at most {SETTINGS_JSON_MAX} characters as JSON", "settings")
    return settings


def encode_settings(settings: dict) -> str:
    """The stored form of `media_sources.settings`."""
    return json.dumps(settings, ensure_ascii=False, separators=(",", ":"))


def _unavailable(detail: str) -> SourceError:
    return SourceError(ErrorCode.source_unavailable, log_detail=detail)


class SourceRegistry:
    def __init__(self, db: Database, keyring: Keyring) -> None:
        self._db = db
        self._keyring = keyring
        self._cache: dict[int, tuple[tuple, MediaSource]] = {}
        self._retired: list[MediaSource] = []

    async def get(self, source_id: int) -> MediaSource:
        """The source for a live, enabled row. Raises `SourceError`
        (source_unavailable) otherwise."""
        async with self._db.read() as conn:
            row = await rows.get(conn, source_id)
        if row is None:
            raise _unavailable(f"source {source_id} does not exist or is deleted")
        if not row.enabled:
            raise _unavailable(f"source {source_id} is disabled")

        fingerprint = (row.type, row.base_url, row.settings, row.secret_encrypted)
        cached = self._cache.get(source_id)
        if cached is not None and cached[0] == fingerprint:
            return cached[1]

        source = self._build(row)
        if cached is not None:
            self._retired.append(cached[1])
        self._cache[source_id] = (fingerprint, source)
        return source

    async def check(self, source_id: int) -> None:
        """Build a fresh, uncached source from the live row, enabled or not, and
        ask it to contact its server. Raises `SourceError`."""
        async with self._db.read() as conn:
            row = await rows.get(conn, source_id)
        if row is None:
            raise _unavailable(f"source {source_id} does not exist or is deleted")
        source = self._build(row)
        try:
            await source.check()
        finally:
            closer = getattr(source, "aclose", None)
            if closer is not None:
                await closer()

    def seal_secret(self, source_id: int, secret: str) -> str:
        """The ciphertext for `media_sources.secret_encrypted`, bound to the id."""
        return self._keyring.encrypt(secret, source_aad(source_id))

    def _build(self, row: SourceRow) -> MediaSource:
        source_id = row.id
        source_type = _TYPES.get(row.type)
        if source_type is None:
            raise _unavailable(f"source {source_id} has unknown type {row.type!r}")
        try:
            options = json.loads(row.settings)
        except ValueError:
            options = None
        if not isinstance(options, dict):
            raise _unavailable(f"source {source_id} settings are not a JSON object")
        secret = None
        if row.secret_encrypted is not None:
            try:
                secret = self._keyring.decrypt(
                    row.secret_encrypted, source_aad(source_id)
                )
            except DecryptError as err:
                raise _unavailable(f"source {source_id} credential: {err}") from err
        return source_type.build(row, secret, options, DbItemCache(self._db, source_id))

    async def aclose(self) -> None:
        for source in [*self._retired, *(s for _, s in self._cache.values())]:
            closer = getattr(source, "aclose", None)
            if closer is not None:
                try:
                    await closer()
                except Exception:
                    log.exception("closing a media source failed")
        self._cache.clear()
        self._retired.clear()
