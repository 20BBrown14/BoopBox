# 12b — Filling pages and retrying throttled requests

Step 3 (Browsing) · Depends on: 12a · Size: M

## Goal

A browse page is never empty while there's more music after it, and
throttled requests follow the retry rules in ui_design.md "Seeding".

## Changes

- `children()` keeps fetching upstream pages until it has `limit` nodes or
  reaches the end, with no cap. Every request asks for `limit` items, so a
  page never holds more than `limit`. Once the page is full, `next_offset`
  points just past the last item used.
- `app/sources/retry.py`: `parse_retry_after` (seconds or an HTTP date) and
  the two policies.
  - Interactive (picker, `members`, `duration`, `open`, `check`): a 429 or 503
    with `Retry-After` of 5 seconds or less waits once and retries once.
    Anything else is `source_unavailable`.
  - Seed: 429, 502, 503, 504 and connection errors retry with backoff (1 s,
    doubling, each wait at most 1 h). Without `Retry-After`, it gives up 24 h
    after the first failure of the streak. With `Retry-After`, it waits at
    least that long and retries indefinitely.
- `JellyfinSource` takes `sleep` and `now` callables, so tests don't wait.

## Tests

Page filling across several upstream pages, including all-empty pages and an
exact `limit`; `parse_retry_after` forms; each interactive case; seed backoff
timing, the 24 h give-up, indefinite waits with `Retry-After`, and a
non-retryable status failing at once.

## Review focus

No request path can wait longer than 5 seconds on behalf of a box or the
picker.
