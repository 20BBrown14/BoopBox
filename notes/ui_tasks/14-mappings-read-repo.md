# 14 — Mappings read repository

Step 4 (Mappings) · Depends on: 01 · Size: M

## Goal

List and detail queries for mappings in `app/db/mappings.py`.

## Changes

- `MappingSummary` with the `MappingOut` fields from ui_design.md, including
  `device_count`, `entry_count`, `missing_count` and `unusable_count` from
  grouped subqueries.
- `list_mappings(conn, sort, search, needs_attention, limit, offset)` and
  `count_mappings` with the same filters. Sort columns `id`, `name`
  (`lower()`), `slug`, `updated_at`.
- `search` matches `lower(name)` or `slug` with `LIKE`, escaping `%`, `_` and
  the escape character.
- `get_detail(conn, id)`: summary plus `device_ids` and live entries in
  `position, created_at, id` order with `source_name` and `source_usable`.

## Tests

Counts with deleted entries and disabled or deleted sources; each filter; the
`LIKE` escaping; each sort; detail order.

## Review focus

The counts stay one query per page, not one per mapping.
