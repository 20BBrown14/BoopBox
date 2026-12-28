# 38 — Rename mappings to mixes: server

Step 8 (Mixes) · Depends on: — · Size: L

## Goal

"Mix" everywhere on the server, with no change in behavior. See
[mixes_design.md](../mixes_design.md#rename).

## Changes

- `app/db/tables.py`: rename the three tables, the `mapping_id` columns in
  `mix_devices`, `mix_entries`, `playback_progress` and `boops`, and their
  indexes. No migration; the schema stays at version 2.
- `app/db/mappings.py` → `app/db/mixes.py`,
  `app/mappings.py` → `app/mixes.py`, `app/playback.py`, `app/db/progress.py`,
  `app/db/boops.py`, `app/db/tags.py`, the MQTT handler and service.
- `app/routes/api/mappings.py` → `mixes.py`: `/api/mixes…`, `mix_id`, `Mix*`
  schemas.
- `CATALOG`: `mixes.edit`, "create and edit mixes" (task 40 narrows it).
- The `unknown_tag` default message and log lines.
- Tests renamed and updated.

## Tests

The existing suite passes under the new names.
