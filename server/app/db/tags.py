"""Tags boxes have read, with the mix each one's last slug finds."""

from dataclasses import dataclass

from sqlalchemy import ColumnElement, Select, func, select
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.sorting import Sort, apply_sort
from app.db.tables import mixes, tags

# What str.strip() removes from ASCII text, so the match agrees with
# normalize_slug on boops.
_WHITESPACE = " \t\n\r\f\v"


@dataclass(frozen=True)
class TagRow:
    id: int
    uid: str
    first_seen_at: str
    first_seen_device_id: str
    first_slug: str
    last_seen_at: str
    last_seen_device_id: str
    last_slug: str
    rewritten: bool
    mix_id: int | None
    mix_name: str | None


def _joined():
    """At most one mix per tag, since slugs are unique."""
    key = func.lower(func.trim(tags.c.last_slug, _WHITESPACE))
    return tags.outerjoin(mixes, mixes.c.slug == key)


def _where(stmt: Select, has_mix: bool | None) -> Select:
    if has_mix is None:
        return stmt
    m = mixes.c.id
    return stmt.where(m.is_not(None) if has_mix else m.is_(None))


def _rows() -> Select:
    t = tags.c
    return select(
        t.id,
        t.uid,
        t.first_seen_at,
        t.first_seen_device_id,
        t.first_slug,
        t.last_seen_at,
        t.last_seen_device_id,
        t.last_slug,
        (t.first_slug != t.last_slug).label("rewritten"),
        mixes.c.id.label("mix_id"),
        mixes.c.name.label("mix_name"),
    ).select_from(_joined())


def _row(row) -> TagRow:
    return TagRow(**{**row._mapping, "rewritten": bool(row.rewritten)})


def _sort_columns() -> dict[str, ColumnElement]:
    t = tags.c
    return {
        "first_seen_at": t.first_seen_at,
        "last_seen_at": t.last_seen_at,
        "last_slug": func.lower(t.last_slug),
    }


async def list_tags(
    conn: AsyncConnection,
    *,
    sort: Sort,
    has_mix: bool | None,
    limit: int,
    offset: int,
) -> list[TagRow]:
    """`has_mix` keeps tags whose last slug finds a mix (true) or doesn't
    (false); None keeps all."""
    stmt = apply_sort(_where(_rows(), has_mix), sort, _sort_columns(), tags.c.id)
    rows = await conn.execute(stmt.limit(limit).offset(offset))
    return [_row(row) for row in rows]


async def count_tags(conn: AsyncConnection, *, has_mix: bool | None) -> int:
    stmt = _where(select(func.count()).select_from(_joined()), has_mix)
    return await conn.scalar(stmt)


async def get(conn: AsyncConnection, tag_id: int) -> TagRow | None:
    row = (await conn.execute(_rows().where(tags.c.id == tag_id))).first()
    return None if row is None else _row(row)
