import json
import unicodedata
from dataclasses import dataclass

from sqlalchemy import ColumnElement, Select, delete, func, insert, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db import source_items
from app.db.sorting import Sort, apply_sort
from app.db.tables import mapping_entries, source_seeds
from app.db.tables import media_sources as t


class NameTaken(Exception):
    """Another live source has this name, ignoring case."""


class EndpointTaken(Exception):
    """Another live source of this type points at this base URL."""


@dataclass(frozen=True)
class SourceRow:
    id: int
    type: str
    name: str
    base_url: str
    settings: str
    secret_encrypted: str | None
    enabled: bool


@dataclass(frozen=True)
class SourceSummary:
    id: int
    type: str
    name: str
    base_url: str
    settings: dict
    enabled: bool
    secret_set: bool
    entry_count: int
    created_at: str
    updated_at: str


def name_key(name: str) -> str:
    """NFC and Unicode case-folded, for `media_sources.name_key`."""
    return unicodedata.normalize("NFC", unicodedata.normalize("NFC", name).casefold())


async def get(conn: AsyncConnection, source_id: int) -> SourceRow | None:
    """A live source, enabled or not, with its ciphertext. Only the registry
    and the source routes' build step should need this."""
    row = (
        await conn.execute(
            select(
                t.c.id,
                t.c.type,
                t.c.name,
                t.c.base_url,
                t.c.settings,
                t.c.secret_encrypted,
                t.c.enabled,
            ).where(t.c.id == source_id, t.c.deleted_at.is_(None))
        )
    ).first()
    if row is None:
        return None
    return SourceRow(**{**row._mapping, "enabled": bool(row.enabled)})


def _summary_select() -> Select:
    entries = (
        select(func.count())
        .where(
            mapping_entries.c.source_id == t.c.id,
            mapping_entries.c.deleted_at.is_(None),
        )
        .scalar_subquery()
    )
    return select(
        t.c.id,
        t.c.type,
        t.c.name,
        t.c.base_url,
        t.c.settings,
        t.c.enabled,
        t.c.secret_encrypted.is_not(None).label("secret_set"),
        entries.label("entry_count"),
        t.c.created_at,
        t.c.updated_at,
    ).where(t.c.deleted_at.is_(None))


def _settings(raw: str) -> dict:
    """Only string values, which is all a source type declares."""
    try:
        value = json.loads(raw)
    except ValueError:
        return {}
    if not isinstance(value, dict):
        return {}
    return {k: v for k, v in value.items() if isinstance(v, str)}


def _summary(row) -> SourceSummary:
    return SourceSummary(
        **{
            **row._mapping,
            "settings": _settings(row.settings),
            "enabled": bool(row.enabled),
            "secret_set": bool(row.secret_set),
        }
    )


def _sort_columns() -> dict[str, ColumnElement]:
    return {"name": t.c.name_key}


async def list_sources(
    conn: AsyncConnection, *, limit: int, offset: int, sort: Sort
) -> list[SourceSummary]:
    """A page of live sources, enabled or not."""
    stmt = apply_sort(_summary_select(), sort, _sort_columns(), t.c.id)
    rows = await conn.execute(stmt.limit(limit).offset(offset))
    return [_summary(row) for row in rows]


async def count_sources(conn: AsyncConnection) -> int:
    return await conn.scalar(
        select(func.count()).select_from(t).where(t.c.deleted_at.is_(None))
    )


async def get_summary(conn: AsyncConnection, source_id: int) -> SourceSummary | None:
    row = (await conn.execute(_summary_select().where(t.c.id == source_id))).first()
    return None if row is None else _summary(row)


def _taken(err: IntegrityError) -> Exception | None:
    # CHECK failures are IntegrityErrors too; only the two indexes are clashes.
    message = str(err.orig)
    if "UNIQUE constraint failed: media_sources.name_key" in message:
        return NameTaken()
    if "UNIQUE constraint failed: media_sources.type, media_sources.base_url" in (
        message
    ):
        return EndpointTaken()
    return None


async def create(
    conn: AsyncConnection,
    *,
    type: str,
    name: str,
    base_url: str,
    settings: str,
    actor: int,
    now: str,
) -> int:
    """The new source's id. Raises `NameTaken` or `EndpointTaken`."""
    try:
        return await conn.scalar(
            insert(t)
            .values(
                type=type,
                name=name,
                name_key=name_key(name),
                base_url=base_url,
                settings=settings,
                created_at=now,
                created_by=actor,
                updated_at=now,
                updated_by=actor,
            )
            .returning(t.c.id)
        )
    except IntegrityError as err:
        taken = _taken(err)
        if taken is not None:
            raise taken from err
        raise


@dataclass(frozen=True)
class SourceChanges:
    """Fields to set on a source; None leaves that field alone. `settings` is
    the stored JSON text."""

    name: str | None = None
    base_url: str | None = None
    settings: str | None = None
    enabled: bool | None = None


async def update_source(
    conn: AsyncConnection, source_id: int, changes: SourceChanges, actor: int, now: str
) -> None:
    """Apply what differs from the stored values on a live source, stamping
    `updated_*` only if something does. Raises `NameTaken` or `EndpointTaken`."""
    current = (
        await conn.execute(
            select(t.c.name, t.c.base_url, t.c.settings, t.c.enabled).where(
                t.c.id == source_id, t.c.deleted_at.is_(None)
            )
        )
    ).first()
    if current is None:
        return
    values: dict = {}
    if changes.name is not None and changes.name != current.name:
        values["name"] = changes.name
        values["name_key"] = name_key(changes.name)
    if changes.base_url is not None and changes.base_url != current.base_url:
        values["base_url"] = changes.base_url
    if changes.settings is not None and changes.settings != current.settings:
        values["settings"] = changes.settings
    if changes.enabled is not None and changes.enabled != bool(current.enabled):
        values["enabled"] = int(changes.enabled)
    if not values:
        return
    try:
        await conn.execute(
            update(t)
            .where(t.c.id == source_id)
            .values(**values, updated_at=now, updated_by=actor)
        )
    except IntegrityError as err:
        taken = _taken(err)
        if taken is not None:
            raise taken from err
        raise
    if "base_url" in values:
        # A different server: nothing learned about the old one applies.
        await source_items.clear(conn, source_id)


async def soft_delete(
    conn: AsyncConnection, source_id: int, actor: int, now: str
) -> bool:
    """Also drops the credential, the item cache and the seed: nothing can use
    a deleted source again. Entries stay and fail as source unavailable."""
    result = await conn.execute(
        update(t)
        .where(t.c.id == source_id, t.c.deleted_at.is_(None))
        .values(secret_encrypted=None, deleted_at=now, deleted_by=actor)
    )
    if result.rowcount != 1:
        return False
    await source_items.clear(conn, source_id)
    await conn.execute(
        delete(source_seeds).where(source_seeds.c.source_id == source_id)
    )
    return True


async def set_secret(
    conn: AsyncConnection,
    source_id: int,
    ciphertext: str | None,
    *,
    actor: int | None,
    now: str,
) -> bool:
    """`actor` is None from the CLI."""
    result = await conn.execute(
        update(t)
        .where(t.c.id == source_id, t.c.deleted_at.is_(None))
        .values(secret_encrypted=ciphertext, updated_at=now, updated_by=actor)
    )
    return result.rowcount == 1
