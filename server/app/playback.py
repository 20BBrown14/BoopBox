"""Slug -> one concrete (source, item) to play, per the mapping's settings.

`random` + `one` picks fresh on every boop. Every other pair keeps its play
order in playback_progress: `sequential` + `one` moves one item per boop, and
`all` / `all_repeat` move when the box reports an item finishing.
"""

import logging
import random
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from app.db import mappings, progress
from app.db.engine import Database
from app.db.mappings import Entry, Mapping
from app.db.progress import Progress, Slot
from app.db.timestamps import timestamp
from app.errors import ErrorCode
from app.mappings import SLUG_MAX, normalize_slug
from app.types.source import SourceError

log = logging.getLogger(__name__)

QUEUE_CAP = 1000
# Bounds the upstream calls one boop can make when items keep failing.
MAX_ATTEMPTS = 5


@dataclass
class Resolution:
    outcome: str
    mapping_id: int | None = None
    entry_id: int | None = None
    source_id: int | None = None
    item: str | None = None
    duration: int | None = None
    pos: int | None = None
    entry_status: dict[int, str] = field(default_factory=dict)


class _Attempt:
    def __init__(self, sources, rng: random.Random, res: Resolution) -> None:
        self.sources = sources
        self.rng = rng
        self.res = res
        self.tries = 0
        self.item_failed = False

    def _note(self, entry: Entry, err: SourceError, mark: bool) -> None:
        log.info("entry %d: %s", entry.id, err.log_detail or err.code)
        if err.code is ErrorCode.item_unavailable:
            self.item_failed = True
            if mark:
                self.res.entry_status[entry.id] = "missing"

    async def expand(self, entry: Entry) -> list[str]:
        self.tries += 1
        try:
            source = await self.sources.get(entry.source_id)
            members = await source.members(entry.item)
        except SourceError as err:
            self._note(entry, err, mark=True)
            return []
        self.res.entry_status[entry.id] = "ok"
        return members

    async def queue(self, group: list[Entry], play_order: str) -> list[Slot]:
        pool: list[Slot] = []
        for entry in group:
            if entry.kind == "item":
                pool.append(Slot(entry.id, entry.item))
            else:
                pool.extend(Slot(entry.id, m) for m in await self.expand(entry))
        if len(pool) > QUEUE_CAP:
            log.warning(
                "mapping %d: queue truncated to %d", self.res.mapping_id, QUEUE_CAP
            )
            pool = pool[:QUEUE_CAP]
        if play_order == "random":
            self.rng.shuffle(pool)
        return pool

    async def play(self, entry: Entry, item: str) -> bool:
        self.tries += 1
        try:
            source = await self.sources.get(entry.source_id)
            duration = await source.duration(item)
        except SourceError as err:
            self._note(entry, err, mark=entry.kind == "item")
            return False
        if entry.kind == "item":
            self.res.entry_status[entry.id] = "ok"
        self.res.outcome = "played"
        self.res.entry_id = entry.id
        self.res.source_id = entry.source_id
        self.res.item = item
        self.res.duration = duration
        return True

    async def play_from(
        self,
        queue: tuple[Slot, ...] | list[Slot],
        start: int,
        entries: dict[int, Entry],
        *,
        wrap: bool,
    ) -> int | None:
        """The index that played, trying later items when one fails."""
        order = list(range(start, len(queue)))
        if wrap:
            order += range(min(start, len(queue)))
        for index in order:
            entry = entries.get(queue[index].entry_id)
            if entry is None:
                continue
            if await self.play(entry, queue[index].item):
                return index
            if self.tries >= MAX_ATTEMPTS:
                break
        return None

    async def fresh(
        self, usable: list[Entry], play_order: str
    ) -> tuple[list[Slot], int] | None:
        """A new queue and the index that played. Entries marked missing are
        only tried when nothing else plays."""
        entries = {e.id: e for e in usable}
        healthy = [e for e in usable if e.status != "missing"]
        missing = [e for e in usable if e.status == "missing"]
        for group in (healthy, missing):
            if not group:
                continue
            queue = await self.queue(group, play_order)
            index = await self.play_from(queue, 0, entries, wrap=False)
            if index is not None:
                return queue, index
            if self.tries >= MAX_ATTEMPTS:
                break
        return None

    def done(self) -> Resolution:
        if self.res.outcome != "played":
            self.res.outcome = (
                "item_unavailable" if self.item_failed else "source_unavailable"
            )
        return self.res


async def _lookup(
    db: Database, device_id: str, slug: str
) -> tuple[Mapping, list[Entry]] | Resolution:
    key = normalize_slug(slug)
    if not key or len(key) > SLUG_MAX:
        return Resolution("unknown_tag")
    async with db.read() as conn:
        mapping = await mappings.find_by_slug(conn, key)
        if mapping is None:
            return Resolution("unknown_tag")
        if not mapping.all_devices and not await mappings.device_listed(
            conn, mapping.id, device_id
        ):
            return Resolution("out_of_scope", mapping_id=mapping.id)
        entries = await mappings.live_entries(conn, mapping.id)
    return mapping, entries


def _idle_since(idle_days: int) -> str:
    return timestamp(datetime.now(UTC) - timedelta(days=idle_days))


async def _store(
    db: Database,
    mapping: Mapping,
    device_id: str,
    placed: tuple[tuple[Slot, ...] | list[Slot], int] | None,
    res: Resolution,
) -> None:
    async with db.write() as conn:
        if placed is None:
            await progress.drop(conn, mapping.id, device_id)
            return
        queue, index = placed
        if mapping.play_type == "one":
            position = (index + 1) % len(queue)
        else:
            position = res.pos = index
        await progress.put(
            conn, mapping.id, device_id, Progress(tuple(queue), position), timestamp()
        )


async def resolve(
    db: Database,
    sources,
    device_id: str,
    slug: str,
    *,
    rng: random.Random,
    idle_days: int,
) -> Resolution:
    """For a boop. A pass in progress resumes at its current item."""
    found = await _lookup(db, device_id, slug)
    if isinstance(found, Resolution):
        return found
    mapping, entries = found
    res = Resolution("item_unavailable", mapping_id=mapping.id)
    usable = [e for e in entries if e.source_usable]
    if not usable:
        if entries:
            res.outcome = "source_unavailable"
        return res

    attempt = _Attempt(sources, rng, res)
    if mapping.play_order == "random" and mapping.play_type == "one":
        await attempt.fresh(usable, mapping.play_order)
        return attempt.done()

    async with db.read() as conn:
        saved = await progress.get(
            conn, mapping.id, device_id, idle_since=_idle_since(idle_days)
        )
    placed = None
    if saved is not None:
        index = await attempt.play_from(
            saved.queue,
            saved.position,
            {e.id: e for e in usable},
            wrap=mapping.play_type != "all",
        )
        if index is not None:
            placed = (saved.queue, index)
    if placed is None and attempt.tries < MAX_ATTEMPTS:
        placed = await attempt.fresh(usable, mapping.play_order)
    await _store(db, mapping, device_id, placed, res)
    return attempt.done()


async def advance(
    db: Database,
    sources,
    device_id: str,
    slug: str,
    pos: int,
    *,
    rng: random.Random,
    idle_days: int,
    give_up: bool = False,
) -> Resolution | None:
    """For a box reporting item `pos` finished: the next item of its pass.
    None when the report doesn't match the pass, or `give_up` ended it."""
    found = await _lookup(db, device_id, slug)
    if isinstance(found, Resolution) or found[0].play_type == "one":
        return None
    mapping, entries = found
    async with db.read() as conn:
        saved = await progress.get(
            conn, mapping.id, device_id, idle_since=_idle_since(idle_days)
        )
    if saved is None or saved.position != pos:
        log.info(
            "mapping %d: %s finished %d, not the current item; ignoring",
            mapping.id,
            device_id,
            pos,
        )
        return None
    res = Resolution("item_unavailable", mapping_id=mapping.id)
    if give_up:
        log.warning("mapping %d: %s keeps failing; pass ended", mapping.id, device_id)
        await _store(db, mapping, device_id, None, res)
        return None

    usable = [e for e in entries if e.source_usable]
    attempt = _Attempt(sources, rng, res)
    placed = None
    index = await attempt.play_from(
        saved.queue, pos + 1, {e.id: e for e in usable}, wrap=False
    )
    if index is not None:
        placed = (saved.queue, index)
    elif mapping.play_type == "all_repeat" and usable and attempt.tries < MAX_ATTEMPTS:
        placed = await attempt.fresh(usable, mapping.play_order)
    await _store(db, mapping, device_id, placed, res)
    return attempt.done()
