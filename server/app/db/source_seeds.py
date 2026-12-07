"""Seed jobs, one row per source. Writes after `start` carry the run's
`started_at`, so a cancelled run can't overwrite a newer one."""

from dataclasses import dataclass

from sqlalchemy import select, update
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import media_sources
from app.db.tables import source_seeds as t


@dataclass(frozen=True)
class Seed:
    state: str
    started_at: str
    finished_at: str | None
    items_done: int
    items_total: int | None
    retry_at: str | None
    throttled_since: str | None
    error: str | None


_COLUMNS = (
    t.c.state,
    t.c.started_at,
    t.c.finished_at,
    t.c.items_done,
    t.c.items_total,
    t.c.retry_at,
    t.c.throttled_since,
    t.c.error,
)


def _seed(row) -> Seed:
    return Seed(**{column.name: getattr(row, column.name) for column in _COLUMNS})


async def get(conn: AsyncConnection, source_id: int) -> Seed | None:
    row = (
        await conn.execute(select(*_COLUMNS).where(t.c.source_id == source_id))
    ).first()
    return None if row is None else _seed(row)


async def get_many(conn: AsyncConnection, source_ids: list[int]) -> dict[int, Seed]:
    if not source_ids:
        return {}
    rows = await conn.execute(
        select(t.c.source_id, *_COLUMNS).where(t.c.source_id.in_(source_ids))
    )
    return {row.source_id: _seed(row) for row in rows}


async def start(conn: AsyncConnection, source_id: int, now: str) -> None:
    """A fresh `running` seed, replacing any earlier one."""
    values = {
        "state": "running",
        "started_at": now,
        "finished_at": None,
        "items_done": 0,
        "items_total": None,
        "retry_at": None,
        "throttled_since": None,
        "error": None,
    }
    stmt = insert(t).values(source_id=source_id, **values)
    await conn.execute(
        stmt.on_conflict_do_update(index_elements=[t.c.source_id], set_=values)
    )


async def _update_run(
    conn: AsyncConnection, source_id: int, started_at: str, **values
) -> bool:
    result = await conn.execute(
        update(t)
        .where(
            t.c.source_id == source_id,
            t.c.started_at == started_at,
            t.c.state == "running",
        )
        .values(**values)
    )
    return result.rowcount == 1


async def progress(
    conn: AsyncConnection, source_id: int, started_at: str, done: int, total: int
) -> bool:
    return await _update_run(
        conn, source_id, started_at, items_done=done, items_total=total
    )


async def throttled(
    conn: AsyncConnection,
    source_id: int,
    started_at: str,
    *,
    retry_at: str | None,
    since: str | None,
) -> bool:
    """Both None when a request went through again."""
    return await _update_run(
        conn, source_id, started_at, retry_at=retry_at, throttled_since=since
    )


async def finish(
    conn: AsyncConnection,
    source_id: int,
    started_at: str,
    now: str,
    *,
    error: str | None = None,
) -> bool:
    """`done`, or `failed` with an error code."""
    return await _update_run(
        conn,
        source_id,
        started_at,
        state="done" if error is None else "failed",
        finished_at=now,
        retry_at=None,
        throttled_since=None,
        error=error,
    )


async def to_resume(conn: AsyncConnection) -> list[int]:
    """Live, enabled sources whose seed is running or that have none."""
    s = media_sources
    rows = await conn.execute(
        select(s.c.id)
        .select_from(s.outerjoin(t, t.c.source_id == s.c.id))
        .where(
            s.c.deleted_at.is_(None),
            s.c.enabled == 1,
            (t.c.source_id.is_(None)) | (t.c.state == "running"),
        )
        .order_by(s.c.id)
    )
    return list(rows.scalars())
