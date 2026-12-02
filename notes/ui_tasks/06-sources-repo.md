# 06 — Sources repository

Step 2 (Sources) · Depends on: 01 · Size: M

## Goal

Read and write functions for `media_sources` in `app/db/sources.py`.

## Changes

- `SourceSummary` (no secret): the `SourceOut` fields from ui_design.md
  including `secret_set` and `entry_count`.
- `entry_count` counts live entries on mappings that use the source.
  Mappings are hard-deleted, so every entry row belongs to a live mapping.
- `list_sources(conn, sort, limit, offset)` and `count_sources`; sort columns
  `id` and `name` (`name_key`).
- `get_summary`, `create`, `update`, `soft_delete`. Writes stamp `updated_*`;
  `create` stamps `created_*`.
- `NameTaken` and `EndpointTaken`, raised from the two partial unique indexes.
- `set_secret` gains the actor (it is `None` from the CLI).
- `app/sources/urls.py`: `normalize_base_url(raw)` and its validation, per the
  limits in data_design.md.

## Tests

Each function; both conflicts, including after a delete freeing the name;
`entry_count` ignores soft-deleted entries; URL normalization and rejection
cases.

## Review focus

No query returns `secret_encrypted` except `get`, which the registry uses.
