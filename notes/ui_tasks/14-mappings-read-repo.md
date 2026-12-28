# 14 — Mappings read repository

Step 4 (Mappings) · Depends on: 01 · Size: M

## Goal

List and detail queries for mappings in `app/db/mappings.py`.

## Changes

- `MappingSummary` with the `MappingOut` fields from ui_design.md, including
  `device_count`, `entry_count`, `missing_count` and `unusable_count` from
  grouped subqueries LEFT JOINed to `mappings`. An entry can count as both
  missing and unusable.
- `device_count` and `device_ids` leave out soft-deleted boxes. Revoked boxes
  still count.
- `list_mappings(conn, sort, search, needs_attention, limit, offset)` and
  `count_mappings` with the same filters. Sort columns `id`, `name`
  (`lower()`), `slug`, `updated_at`.
- `search` matches `instr(lower(name), lower(q))` or `instr(slug, lower(q))`,
  so `%` and `_` are literal with no escaping. SQLite's `lower()` folds ASCII
  only. The route (task 15) trims and NFC-normalizes `q`.
- `get_detail(conn, id)`: summary plus `created_at`, `device_ids` by id and
  live entries in `position, created_at, id` order with `source_name` (null
  when the source is deleted) and `source_usable`.
- `Entry` and `live_entries` (used by playback) stay as they are.

## Tests

Counts with deleted entries, deleted boxes and disabled or deleted sources;
each filter; `%` and `_` matching literally; each sort; detail order.

## Review focus

The counts stay one query per page, not one per mapping.
