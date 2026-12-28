# 16 — `POST /api/mappings`

Step 4 (Mappings) · Depends on: 15 · Size: M

## Goal

Create a mapping, following "Choosing the slug" in data_design.md.

## Changes

- `app/mappings.py`: `normalize_slug` and `SLUG_MAX` (moved from
  `app/playback.py`), `slug_problem(slug)` (1-128, `a-z 0-9 / _ -`) and
  `propose_slug(name)`: lowercase, NFKD with combining marks dropped, any
  other character outside `a-z 0-9` (including `/`, `_` and letters such as
  `ß`) as a separator, runs collapsed to one `-`, trimmed of `-`, truncated to
  121 and trimmed again. A name that leaves nothing gives `mapping`.
- `app/db/mappings.py`: `create(conn, slug, name, actor, now)`, raising
  `SlugTaken`, and `slug_taken`.
- Route: a blank `slug` counts as absent. A given slug is normalized with
  `normalize_slug`, validated, and a taken one is `conflict` on `slug`. With
  none, the proposal is tried, then up to 10 candidates with `-` plus 6 random
  `a-z0-9` characters from `secrets`. If all are taken it's `conflict` on
  `slug`. The check and the insert share one write transaction, which holds
  the SQLite write lock.
- Returns `MappingDetail`, status 201.

## Tests

Given slug normalized; invalid and taken slugs; proposal from various names
including emoji-only; suffix on collision; name validation.

## Review focus

The retry loop is bounded.
