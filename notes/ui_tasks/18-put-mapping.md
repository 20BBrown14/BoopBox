# 18 — `PUT /api/mappings/{id}`

Step 4 (Mappings) · Depends on: 16, 17 · Size: S

## Goal

The save endpoint over task 17.

## Changes

- `MappingSave` and `EntrySave` models. Validates name, the play enums,
  `item` (1-256), `title` (up to 256, single line), at most 999 entries, and
  `device_ids` as live devices.
- `Stale` → `conflict` with no field. `EntryProblem` → `invalid_request` on
  `entries.<index>.<field>`.
- Returns `MappingDetail`.

## Tests

Validation fields; stale conflict; unknown device id; a round trip of
GET → PUT unchanged is a no-op.

## Review focus

`field` paths the UI can map onto entry rows.
