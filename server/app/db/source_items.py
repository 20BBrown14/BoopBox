"""What BoopBox has learned about a source's items. Ids are stored lowercased."""

from dataclasses import dataclass

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import source_items as t


@dataclass(frozen=True)
class CachedItem:
    """`etag` and `has_audio` are only known for box sets."""

    type: str
    etag: str | None = None
    has_audio: bool | None = None


async def get_items(
    conn: AsyncConnection, source_id: int, item_ids: list[str]
) -> dict[str, CachedItem]:
    """Keyed by lowercased id; unknown ids are absent."""
    keys = sorted({i.lower() for i in item_ids})
    if not keys:
        return {}
    rows = await conn.execute(
        select(t.c.item_id, t.c.type, t.c.etag, t.c.has_audio).where(
            t.c.source_id == source_id, t.c.item_id.in_(keys)
        )
    )
    return {
        row.item_id: CachedItem(
            type=row.type,
            etag=row.etag,
            has_audio=None if row.has_audio is None else bool(row.has_audio),
        )
        for row in rows
    }


async def put_items(
    conn: AsyncConnection, source_id: int, items: dict[str, CachedItem], now: str
) -> None:
    """Upsert. The type is always written; `etag` and `has_audio` only when
    given, so recording a type never forgets a box set answer."""
    if not items:
        return
    # One row per key: SQLite refuses an upsert that hits the same row twice.
    by_key = {item_id.lower(): item for item_id, item in items.items()}
    stmt = insert(t).values(
        [
            {
                "source_id": source_id,
                "item_id": key,
                "type": item.type,
                "etag": item.etag,
                "has_audio": None if item.has_audio is None else int(item.has_audio),
                "checked_at": None if item.has_audio is None else now,
            }
            for key, item in by_key.items()
        ]
    )
    new = stmt.excluded
    await conn.execute(
        stmt.on_conflict_do_update(
            index_elements=[t.c.source_id, t.c.item_id],
            set_={
                "type": new.type,
                "etag": func.coalesce(new.etag, t.c.etag),
                "has_audio": func.coalesce(new.has_audio, t.c.has_audio),
                "checked_at": func.coalesce(new.checked_at, t.c.checked_at),
            },
        )
    )


async def drop_item(conn: AsyncConnection, source_id: int, item_id: str) -> None:
    await conn.execute(
        delete(t).where(t.c.source_id == source_id, t.c.item_id == item_id.lower())
    )


async def clear(conn: AsyncConnection, source_id: int) -> None:
    await conn.execute(delete(t).where(t.c.source_id == source_id))
