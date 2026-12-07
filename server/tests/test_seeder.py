"""app/sources/seeder.py and app/db/source_seeds.py."""

import asyncio

import pytest

from app.db import source_seeds
from app.errors import ErrorCode
from app.sources import FakeSource, SourceType, register_source_type
from app.sources.seeder import SourceSeeder, _seconds, _stamp
from app.types.source import SourceError
from tests.conftest import add_source, query, run_sql

T0 = "2026-11-21T10:00:00.000Z"


class Scripted(FakeSource):
    """A source whose seed follows a script set by the test."""

    def __init__(self, script) -> None:
        super().__init__()
        self.script = script

    async def seed(self, run) -> None:
        await self.script(run)


@pytest.fixture
def scripted():
    """Register a source type whose seed runs `holder["script"](run)`."""
    holder = {"script": None, "runs": []}

    async def default(run):
        await run.progress(3, 3)

    holder["script"] = default

    def build(row, secret, options, cache):
        async def script(run):
            holder["runs"].append(run)
            await holder["script"](run)

        return Scripted(script)

    register_source_type(SourceType(name="scripted", build=build))
    return holder


class Clock:
    def __init__(self, t: float) -> None:
        self.t = t
        self.waits: list[float] = []

    def now(self) -> float:
        return self.t

    async def sleep(self, seconds: float) -> None:
        self.waits.append(seconds)
        self.t += seconds


def seeder(services, clock: Clock | None = None) -> SourceSeeder:
    if clock is None:
        return SourceSeeder(services.db, services.sources)
    return SourceSeeder(services.db, services.sources, sleep=clock.sleep, now=clock.now)


async def settle(s: SourceSeeder) -> None:
    for _ in range(50):
        if not s._tasks:
            return
        await asyncio.sleep(0.01)
    raise AssertionError("seed tasks didn't finish")


async def seed_of(services, source_id):
    async with services.db.read() as conn:
        return await source_seeds.get(conn, source_id)


def test_stamp_round_trip():
    assert _stamp(_seconds(T0)) == T0
    assert _seconds(None) is None


async def test_a_requested_seed_runs_to_done(env, services):
    add_source(env.db_path, 1)
    s = seeder(services)
    await s.request(1)
    await settle(s)
    seed = await seed_of(services, 1)
    assert (seed.state, seed.items_done, seed.items_total, seed.error) == (
        "done",
        14,
        14,
        None,
    )
    assert seed.finished_at is not None


async def test_a_failed_seed_stores_only_the_code(env, services, scripted):
    async def fail(run):
        raise SourceError(ErrorCode.source_unavailable, log_detail="key=secret 401")

    scripted["script"] = fail
    add_source(env.db_path, 1, type="scripted")
    s = seeder(services)
    await s.request(1)
    await settle(s)
    seed = await seed_of(services, 1)
    assert (seed.state, seed.error) == ("failed", "source_unavailable")
    assert "secret" not in str(query(env.db_path, "SELECT * FROM source_seeds"))


async def test_an_unexpected_error_fails_the_seed(env, services, scripted):
    async def boom(run):
        raise RuntimeError("boom")

    scripted["script"] = boom
    add_source(env.db_path, 1, type="scripted")
    s = seeder(services)
    await s.request(1)
    await settle(s)
    assert (await seed_of(services, 1)).state == "failed"


async def test_start_resumes_unfinished_and_missing_seeds(env, services, scripted):
    db = env.db_path
    for source_id in range(1, 6):
        add_source(
            db,
            source_id,
            type="scripted",
            enabled=source_id != 4,
            deleted=source_id == 5,
        )
    run_sql(
        db,
        "INSERT INTO source_seeds (source_id, state, started_at) VALUES "
        "(2, 'running', ?), (3, 'done', ?)",
        (T0, T0),
    )
    s = seeder(services)
    await s.start()
    await settle(s)
    assert len(scripted["runs"]) == 2
    states = dict(query(db, "SELECT source_id, state FROM source_seeds"))
    assert states == {1: "done", 2: "done", 3: "done"}


async def test_a_resumed_seed_waits_out_retry_at_and_keeps_the_streak(
    env, services, scripted
):
    add_source(env.db_path, 1, type="scripted")
    started = _seconds(T0)
    run_sql(
        env.db_path,
        "INSERT INTO source_seeds (source_id, state, started_at, retry_at, "
        "throttled_since) VALUES (1, 'running', ?, ?, ?)",
        (T0, _stamp(started + 600), _stamp(started - 60)),
    )
    clock = Clock(started)
    s = seeder(services, clock)
    await s.start()
    await settle(s)
    assert clock.waits == [600.0]
    assert scripted["runs"][0].throttled_since == started - 60
    seed = await seed_of(services, 1)
    assert (seed.state, seed.retry_at) == ("done", None)


async def test_waiting_and_recovering_are_recorded(env, services, scripted):
    seen = {}

    async def throttled(run):
        await run.waiting(_seconds(T0) + 30, _seconds(T0))
        async with services.db.read() as conn:
            seen["waiting"] = await source_seeds.get(conn, 1)
        await run.recovered()
        async with services.db.read() as conn:
            seen["recovered"] = await source_seeds.get(conn, 1)

    scripted["script"] = throttled
    add_source(env.db_path, 1, type="scripted")
    s = seeder(services)
    await s.request(1)
    await settle(s)
    waiting = seen["waiting"]
    assert waiting.retry_at == "2026-11-21T10:00:30.000Z"
    assert waiting.throttled_since == T0
    assert (seen["recovered"].retry_at, seen["recovered"].throttled_since) == (
        None,
        None,
    )


async def test_pause_leaves_the_seed_running_and_enabled_resumes_it(
    env, services, scripted
):
    gate = asyncio.Event()

    async def blocked(run):
        await gate.wait()
        await run.progress(1, 1)

    scripted["script"] = blocked
    add_source(env.db_path, 1, type="scripted")
    s = seeder(services)
    await s.request(1)
    await asyncio.sleep(0.05)
    await s.pause(1)
    assert not s.running(1)
    assert (await seed_of(services, 1)).state == "running"

    gate.set()
    await s.enabled(1)
    await settle(s)
    assert (await seed_of(services, 1)).state == "done"


async def test_enabled_leaves_a_done_seed_alone_and_restarts_a_failed_one(
    env, services, scripted
):
    add_source(env.db_path, 1, type="scripted")
    add_source(env.db_path, 2, type="scripted")
    run_sql(
        env.db_path,
        "INSERT INTO source_seeds (source_id, state, started_at, error) VALUES "
        "(1, 'done', ?, NULL), (2, 'failed', ?, 'source_unavailable')",
        (T0, T0),
    )
    s = seeder(services)
    await s.enabled(1)
    await s.enabled(2)
    await settle(s)
    assert len(scripted["runs"]) == 1
    assert (await seed_of(services, 1)).started_at == T0
    seed = await seed_of(services, 2)
    assert (seed.state, seed.error) == ("done", None)


async def test_a_disabled_source_doesnt_seed(env, services, scripted):
    add_source(env.db_path, 1, type="scripted", enabled=False)
    s = seeder(services)
    await s.request(1)
    await settle(s)
    assert scripted["runs"] == []
    assert (await seed_of(services, 1)).state == "running"


async def test_a_restart_supersedes_the_old_run(env, services, scripted):
    gate = asyncio.Event()

    async def first_blocks(run):
        if len(scripted["runs"]) == 1:
            await gate.wait()
        await run.progress(7, 7)

    scripted["script"] = first_blocks
    add_source(env.db_path, 1, type="scripted")
    s = seeder(services)
    await s.request(1)
    await asyncio.sleep(0.05)
    old = scripted["runs"][0]
    await s.request(1)
    await settle(s)

    await old.progress(1, 99)
    async with services.db.write() as conn:
        stale = await source_seeds.finish(
            conn, 1, old._started_at, T0, error="source_unavailable"
        )
    assert stale is False
    seed = await seed_of(services, 1)
    assert (seed.state, seed.items_done, seed.error) == ("done", 7, None)


async def test_stop_cancels_running_seeds(env, services, scripted):
    async def forever(run):
        await asyncio.Event().wait()

    scripted["script"] = forever
    add_source(env.db_path, 1, type="scripted")
    s = seeder(services)
    await s.request(1)
    await asyncio.sleep(0.05)
    await s.stop()
    assert not s.running(1)
    assert (await seed_of(services, 1)).state == "running"
