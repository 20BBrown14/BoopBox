# 16 — `POST /api/mappings`

Step 4 (Mappings) · Depends on: 15 · Size: M

## Goal

Create a mapping, following "Choosing the slug" in data_design.md.

## Changes

- `app/mappings.py`: `slug_problem(slug)` (1-128, `a-z 0-9 / _ -`) and
  `propose_slug(name)`: lowercase, transliterate or drop non-ASCII, runs of
  other characters to `-`, trimmed of `-`, truncated to 121. A name that
  leaves nothing gives `mapping`.
- `app/db/mappings.py`: `create(conn, slug, name, actor, now)`, raising
  `SlugTaken`.
- Route: a given slug is normalized with `normalize_slug`, validated, and a
  taken one is `conflict` on `slug`. With none, the proposal is tried, then
  retried with `-` plus 6 random `a-z0-9` characters until free.
- Returns `MappingDetail`, status 201.

## Tests

Given slug normalized; invalid and taken slugs; proposal from various names
including emoji-only; suffix on collision; name validation.

## Review focus

The retry loop is bounded.
