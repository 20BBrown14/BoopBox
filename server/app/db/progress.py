import json
from dataclasses import dataclass

from sqlalchemy import delete, select
from sqlalchemy.dialects.sqlite import insert as upsert
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import playback_progress


@dataclass(frozen=True)
class Slot:
    entry_id: int
    item: str


@dataclass(frozen=True)
class Progress:
    queue: tuple[Slot, ...]
    position: int


async def get(
    conn: AsyncConnection, mapping_id: int, device_id: str, *, idle_since: str
) -> Progress | None:
    """None when there is no row, or it has been idle since before
    `idle_since`."""
    p = playback_progress.c
    row = (
        await conn.execute(
            select(p.queue, p.position).where(
                p.mapping_id == mapping_id,
                p.device_id == device_id,
                p.last_played_at >= idle_since,
            )
        )
    ).first()
    if row is None:
        return None
    queue = tuple(Slot(s["entry_id"], s["item"]) for s in json.loads(row.queue))
    return Progress(queue, row.position)


async def put(
    conn: AsyncConnection,
    mapping_id: int,
    device_id: str,
    progress: Progress,
    now: str,
) -> None:
    queue = json.dumps(
        [{"entry_id": s.entry_id, "item": s.item} for s in progress.queue],
        separators=(",", ":"),
    )
    stmt = upsert(playback_progress).values(
        mapping_id=mapping_id,
        device_id=device_id,
        queue=queue,
        position=progress.position,
        created_at=now,
        last_played_at=now,
    )
    await conn.execute(
        stmt.on_conflict_do_update(
            index_elements=[
                playback_progress.c.mapping_id,
                playback_progress.c.device_id,
            ],
            set_={
                "queue": stmt.excluded.queue,
                "position": stmt.excluded.position,
                "last_played_at": stmt.excluded.last_played_at,
            },
        )
    )


async def drop(conn: AsyncConnection, mapping_id: int, device_id: str) -> None:
    p = playback_progress.c
    await conn.execute(
        delete(playback_progress).where(
            p.mapping_id == mapping_id, p.device_id == device_id
        )
    )
