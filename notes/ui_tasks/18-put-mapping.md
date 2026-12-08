# 18 — `PUT /api/mappings/{id}`

Step 4 (Mappings) · Depends on: 16, 17 · Size: S

## Goal

The save endpoint over task 17.

## Changes

- `MappingSave` and `EntrySave` models. Validates name, the play enums,
  `item` (1-256, no line breaks or control characters, which also keeps task
  17's placeholder items unique; never trimmed), `title` (trimmed and NFC,
  blank stored as null, up to 256, single line) and at most 999 entries.
  `device_ids` are checked as live devices by `save()`.
- `MappingMissing` → `not_found`. `Stale` → `conflict` with no field.
  `EntryProblem` → `invalid_request` on `entries.<index>.<field>`.
  `DeviceProblem` → `invalid_request` on `device_ids.<index>`.
- Returns `MappingDetail`.

## Tests

Validation fields; stale conflict; unknown device id; a round trip of
GET → PUT unchanged is a no-op.

## Review focus

`field` paths the UI can map onto entry rows.
