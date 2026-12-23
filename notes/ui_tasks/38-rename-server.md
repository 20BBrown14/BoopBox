# 38 — Rename mappings to mixes: server

Step 8 (Mixes) · Depends on: — · Size: L

## Goal

"Mix" everywhere on the server, with no change in behavior. See
[mixes_design.md](../mixes_design.md#rename).

## Changes

- Migration to schema version 3: rename the three tables, the `mapping_id`
  columns in `mix_devices`, `mix_entries`, `playback_progress` and `boops`,
  and their indexes. Move `mappings.edit` grants to `mixes.edit` and drop the
  old permission row.
- `app/db/tables.py`, `app/db/mappings.py` → `app/db/mixes.py`,
  `app/mappings.py` → `app/mixes.py`, `app/playback.py`, `app/db/progress.py`,
  `app/db/boops.py`, `app/db/tags.py`, the MQTT handler and service.
- `app/routes/api/mappings.py` → `mixes.py`: `/api/mixes…`, `mix_id`, `Mix*`
  schemas.
- `CATALOG`: `mixes.edit`, "create and edit mixes" (task 40 narrows it).
- The `unknown_tag` default message and log lines.
- Tests renamed and updated.

## Tests

The migration from a version 2 database with mappings, entries, boxes,
progress, boops and `mappings.edit` grants: everything is there under the new
names and the grants still work. The existing suite passes under the new names.

## Review focus

That the migration runs in the one transaction `prepare_database` opens, and
that `PRAGMA foreign_key_check` is clean after it.
