# 19 — `DELETE /api/mappings/{id}`

Step 4 (Mappings) · Depends on: 15 · Size: S

## Goal

Hard delete a mapping, per data_design.md.

## Changes

- `app/db/mappings.py`: `delete(conn, id)`. The cascades take entries, boxes
  and progress; `boops.mapping_id` and `entry_id` go to NULL.
- Route returns 204; unknown id is `not_found`.

## Tests

Cascades and SET NULL with foreign keys on; the slug is free afterwards and a
boop on it is `unknown_tag`.

## Review focus

Foreign keys are enabled on the write connection, so the cascades run.
