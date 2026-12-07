"""Background seed jobs (ui_design.md "Seeding"). At most one task runs per
source. Job state lives in `source_seeds`, so a restart resumes where the
jobs stood."""

import asyncio
import logging
import time
from datetime import UTC, datetime

from app.db import source_seeds as seeds
from app.db import sources as rows
from app.db.engine import Database
from app.db.timestamps import timestamp
from app.errors import ErrorCode
from app.sources.registry import SourceRegistry
from app.sources.retry import Clock, Sleep
from app.types.source import SourceError

log = logging.getLogger(__name__)


def _stamp(seconds: float) -> str:
    return timestamp(datetime.fromtimestamp(seconds, tz=UTC))


def _seconds(stamp: str | None) -> float | None:
    if stamp is None:
        return None
    return datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp()


class _Run:
    """A `SeedRun` that writes to the seed's row."""

    def __init__(
        self, db: Database, source_id: int, started_at: str, since: float | None
    ) -> None:
        self._db = db
        self._source_id = source_id
        self._started_at = started_at
        self.throttled_since = since

    async def progress(self, done: int, total: int) -> None:
        async with self._db.write() as conn:
            await seeds.progress(conn, self._source_id, self._started_at, done, total)

    async def waiting(self, retry_at: float, since: float) -> None:
        self.throttled_since = since
        log.info(
            "source %s throttled; seed retries at %s",
            self._source_id,
            _stamp(retry_at),
        )
        async with self._db.write() as conn:
            await seeds.throttled(
                conn,
                self._source_id,
                self._started_at,
                retry_at=_stamp(retry_at),
                since=_stamp(since),
            )

    async def recovered(self) -> None:
        self.throttled_since = None
        async with self._db.write() as conn:
            await seeds.throttled(
                conn, self._source_id, self._started_at, retry_at=None, since=None
            )


class SourceSeeder:
    def __init__(
        self,
        db: Database,
        registry: SourceRegistry,
        *,
        sleep: Sleep = asyncio.sleep,
        now: Clock = time.time,
    ) -> None:
        self._db = db
        self._registry = registry
        self._sleep = sleep
        self._now = now
        self._tasks: dict[int, asyncio.Task] = {}

    async def start(self) -> None:
        """Resume every enabled source whose seed is unfinished or missing."""
        async with self._db.write() as conn:
            source_ids = await seeds.to_resume(conn)
            for source_id in source_ids:
                if await seeds.get(conn, source_id) is None:
                    await seeds.start(conn, source_id, timestamp())
        for source_id in source_ids:
            self._spawn(source_id)

    async def stop(self) -> None:
        for source_id in list(self._tasks):
            await self._cancel(source_id)

    async def request(self, source_id: int) -> None:
        """Start a seed over. A disabled source's seed waits for `enabled`."""
        await self._cancel(source_id)
        async with self._db.write() as conn:
            await seeds.start(conn, source_id, timestamp())
        self._spawn(source_id)

    async def enabled(self, source_id: int) -> None:
        """Resume an unfinished seed, or start one if the last one failed or
        there is none."""
        async with self._db.read() as conn:
            seed = await seeds.get(conn, source_id)
        if seed is not None and seed.state == "done":
            return
        if seed is not None and seed.state == "running":
            await self._cancel(source_id)
            self._spawn(source_id)
            return
        await self.request(source_id)

    async def pause(self, source_id: int) -> None:
        """Stop the task and leave the seed `running`, to resume later."""
        await self._cancel(source_id)

    async def forget(self, source_id: int) -> None:
        await self._cancel(source_id)

    def running(self, source_id: int) -> bool:
        task = self._tasks.get(source_id)
        return task is not None and not task.done()

    def _spawn(self, source_id: int) -> None:
        task = asyncio.create_task(self._run(source_id), name=f"seed-{source_id}")
        self._tasks[source_id] = task

        def forget_done(done: asyncio.Task) -> None:
            if self._tasks.get(source_id) is done:
                del self._tasks[source_id]

        task.add_done_callback(forget_done)

    async def _cancel(self, source_id: int) -> None:
        task = self._tasks.pop(source_id, None)
        if task is None:
            return
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass

    async def _run(self, source_id: int) -> None:
        async with self._db.read() as conn:
            seed = await seeds.get(conn, source_id)
            row = await rows.get(conn, source_id)
        if seed is None or seed.state != "running" or row is None or not row.enabled:
            return
        retry_at = _seconds(seed.retry_at)
        if retry_at is not None and retry_at > self._now():
            await self._sleep(retry_at - self._now())

        error: ErrorCode | None = None
        try:
            source = await self._registry.get(source_id)
            await source.seed(
                _Run(
                    self._db,
                    source_id,
                    seed.started_at,
                    _seconds(seed.throttled_since),
                )
            )
        except asyncio.CancelledError:
            raise
        except SourceError as err:
            log.warning("source %s seed failed: %s", source_id, err.log_detail)
            error = err.code
        except Exception:
            log.exception("source %s seed failed", source_id)
            error = ErrorCode.source_unavailable
        async with self._db.write() as conn:
            await seeds.finish(
                conn,
                source_id,
                seed.started_at,
                timestamp(),
                error=None if error is None else str(error),
            )
