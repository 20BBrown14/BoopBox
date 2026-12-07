"""Retry rules for throttled upstream requests (ui_design.md "Seeding").

Interactive requests serve a box or the picker, so they wait at most a few
seconds. Seed requests run in the background and wait as long as it takes.
"""

from collections.abc import Awaitable, Callable
from datetime import UTC
from email.utils import parsedate_to_datetime

import httpx2 as httpx

from app.types.source import SeedRun, SourceError

INTERACTIVE_STATUSES = {429, 503}
INTERACTIVE_MAX_WAIT = 5.0
SEED_STATUSES = {429, 502, 503, 504}
BACKOFF_START = 1.0
BACKOFF_MAX = 3600.0
# Without Retry-After, a seed gives up once a failing streak is this old.
GIVE_UP_AFTER = 24 * 3600.0

# Sends one request; a connection failure raises SourceError.
Send = Callable[[], Awaitable[httpx.Response]]
Sleep = Callable[[float], Awaitable[None]]
Clock = Callable[[], float]


def parse_retry_after(value: str | None, now: float) -> float | None:
    """Seconds to wait, from delta-seconds or an HTTP date. None when absent
    or unreadable; a date in the past is 0."""
    if value is None:
        return None
    value = value.strip()
    if value.isdigit():
        return float(value)
    try:
        when = parsedate_to_datetime(value)
    except (TypeError, ValueError):
        return None
    if when.tzinfo is None:
        when = when.replace(tzinfo=UTC)
    return max(0.0, when.timestamp() - now)


async def interactive(send: Send, *, sleep: Sleep, now: Clock) -> httpx.Response:
    """One retry, only when the server asks for a short wait."""
    response = await send()
    if response.status_code in INTERACTIVE_STATUSES:
        wait = parse_retry_after(response.headers.get("retry-after"), now())
        if wait is not None and wait <= INTERACTIVE_MAX_WAIT:
            await sleep(wait)
            response = await send()
    return response


async def patient(
    send: Send, run: SeedRun, *, sleep: Sleep, now: Clock
) -> httpx.Response:
    """Retries throttling and outages with backoff. Without Retry-After it
    stops once the streak is `GIVE_UP_AFTER` old and returns the last
    response, or raises the last connection error. With Retry-After it
    keeps going."""
    backoff = BACKOFF_START
    while True:
        response: httpx.Response | None
        try:
            response = await send()
            failure = None
        except SourceError as err:
            response, failure = None, err
        if response is not None and response.status_code not in SEED_STATUSES:
            if run.throttled_since is not None:
                await run.recovered()
            return response

        at = now()
        since = run.throttled_since if run.throttled_since is not None else at
        asked = None
        if response is not None:
            asked = parse_retry_after(response.headers.get("retry-after"), at)
        if asked is None and at - since >= GIVE_UP_AFTER:
            if failure is not None:
                raise failure
            return response
        wait = max(asked or 0.0, backoff)
        backoff = min(backoff * 2, BACKOFF_MAX)
        await run.waiting(at + wait, since)
        await sleep(wait)
