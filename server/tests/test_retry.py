"""app/sources/retry.py: Retry-After parsing and the two retry policies."""

from datetime import UTC, datetime
from email.utils import format_datetime

import httpx2 as httpx
import pytest

from app.errors import ErrorCode
from app.sources.retry import (
    BACKOFF_MAX,
    GIVE_UP_AFTER,
    interactive,
    parse_retry_after,
    patient,
)
from app.types.source import SourceError

NOW = 1_800_000_000.0


class Clock:
    def __init__(self) -> None:
        self.t = NOW
        self.waits: list[float] = []

    def now(self) -> float:
        return self.t

    async def sleep(self, seconds: float) -> None:
        self.waits.append(seconds)
        self.t += seconds


class Run:
    """A seed run that records what it was told."""

    def __init__(self, throttled_since: float | None = None) -> None:
        self.throttled_since = throttled_since
        self.waiting_calls: list[tuple[float, float]] = []
        self.recovered_calls = 0

    async def progress(self, done: int, total: int) -> None:
        pass

    async def waiting(self, retry_at: float, since: float) -> None:
        self.waiting_calls.append((retry_at, since))
        self.throttled_since = since

    async def recovered(self) -> None:
        self.recovered_calls += 1
        self.throttled_since = None


def replies(*responses):
    """A send() that returns (or raises) each item in turn, then the last."""
    queue = list(responses)

    async def send() -> httpx.Response:
        item = queue.pop(0) if len(queue) > 1 else queue[0]
        if isinstance(item, Exception):
            raise item
        return item

    return send


def ok() -> httpx.Response:
    return httpx.Response(200, json={})


def status(code: int, retry_after: str | None = None) -> httpx.Response:
    headers = {} if retry_after is None else {"Retry-After": retry_after}
    return httpx.Response(code, headers=headers)


def down() -> SourceError:
    return SourceError(ErrorCode.source_unavailable, log_detail="refused")


# --- parse_retry_after ---


def _http_date(seconds_from_now: float) -> str:
    return format_datetime(
        datetime.fromtimestamp(NOW + seconds_from_now, tz=UTC), usegmt=True
    )


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("5", 5.0),
        (" 0 ", 0.0),
        (_http_date(120), 120.0),
        (_http_date(-30), 0.0),
        (None, None),
        ("soon", None),
        ("-3", None),
        ("1.5", None),
    ],
)
def test_parse_retry_after(value, expected):
    assert parse_retry_after(value, NOW) == expected


# --- interactive ---


async def test_interactive_passes_through_success_and_other_errors():
    clock = Clock()
    for response in (ok(), status(500), status(502, "1")):
        got = await interactive(replies(response), sleep=clock.sleep, now=clock.now)
        assert got.status_code == response.status_code
    assert clock.waits == []


@pytest.mark.parametrize("code", [429, 503])
async def test_interactive_retries_once_after_a_short_wait(code):
    clock = Clock()
    got = await interactive(
        replies(status(code, "5"), ok()), sleep=clock.sleep, now=clock.now
    )
    assert got.status_code == 200
    assert clock.waits == [5.0]


@pytest.mark.parametrize("retry_after", [None, "6", "soon"])
async def test_interactive_doesnt_wait_otherwise(retry_after):
    clock = Clock()
    got = await interactive(
        replies(status(429, retry_after), ok()), sleep=clock.sleep, now=clock.now
    )
    assert got.status_code == 429
    assert clock.waits == []


async def test_interactive_retries_only_once():
    clock = Clock()
    got = await interactive(
        replies(status(429, "1"), status(429, "1"), ok()),
        sleep=clock.sleep,
        now=clock.now,
    )
    assert got.status_code == 429
    assert clock.waits == [1.0]


async def test_interactive_doesnt_retry_connection_errors():
    clock = Clock()
    with pytest.raises(SourceError):
        await interactive(replies(down(), ok()), sleep=clock.sleep, now=clock.now)
    assert clock.waits == []


# --- patient ---


async def test_patient_backs_off_then_recovers():
    clock, run = Clock(), Run()
    got = await patient(
        replies(status(503), status(429), down(), status(502), ok()),
        run,
        sleep=clock.sleep,
        now=clock.now,
    )
    assert got.status_code == 200
    assert clock.waits == [1.0, 2.0, 4.0, 8.0]
    assert [since for _, since in run.waiting_calls] == [NOW] * 4
    assert run.waiting_calls[0][0] == NOW + 1
    assert run.recovered_calls == 1
    assert run.throttled_since is None


async def test_patient_waits_at_least_the_retry_after():
    clock, run = Clock(), Run()
    await patient(
        replies(status(429, "30"), status(429, "1"), ok()),
        run,
        sleep=clock.sleep,
        now=clock.now,
    )
    assert clock.waits == [30.0, 2.0]


async def test_patient_backoff_is_capped():
    clock, run = Clock(), Run()
    await patient(
        replies(*[status(503)] * 14, ok()), run, sleep=clock.sleep, now=clock.now
    )
    assert max(clock.waits) == BACKOFF_MAX
    assert clock.waits[-1] == BACKOFF_MAX


async def test_patient_gives_up_a_day_into_a_streak_without_retry_after():
    clock, run = Clock(), Run()
    got = await patient(replies(status(503)), run, sleep=clock.sleep, now=clock.now)
    assert got.status_code == 503
    assert clock.t - NOW >= GIVE_UP_AFTER
    assert clock.t - NOW < GIVE_UP_AFTER + BACKOFF_MAX


async def test_patient_raises_the_last_connection_error_when_giving_up():
    clock, run = Clock(), Run()
    with pytest.raises(SourceError):
        await patient(replies(down()), run, sleep=clock.sleep, now=clock.now)


async def test_patient_keeps_a_streak_started_before_a_restart():
    clock, run = Clock(), Run(throttled_since=NOW - GIVE_UP_AFTER)
    got = await patient(
        replies(status(429), ok()), run, sleep=clock.sleep, now=clock.now
    )
    assert got.status_code == 429
    assert clock.waits == []


async def test_patient_with_retry_after_never_gives_up():
    clock, run = Clock(), Run(throttled_since=NOW - 10 * GIVE_UP_AFTER)
    got = await patient(
        replies(*[status(429, "3600")] * 30, ok()),
        run,
        sleep=clock.sleep,
        now=clock.now,
    )
    assert got.status_code == 200
    assert len(clock.waits) == 30


@pytest.mark.parametrize("code", [400, 401, 403, 404, 500])
async def test_patient_returns_other_statuses_at_once(code):
    clock, run = Clock(), Run()
    got = await patient(replies(status(code)), run, sleep=clock.sleep, now=clock.now)
    assert got.status_code == code
    assert clock.waits == []
    assert run.recovered_calls == 0
