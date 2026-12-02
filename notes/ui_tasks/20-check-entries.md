# 20 — `POST /api/mappings/{id}/check`

Step 4 (Mappings) · Depends on: 11, 15 · Size: S

## Goal

Re-check a mapping's entries against their sources.

## Changes

- Group live entries by source; for each usable source call `lookup()` with
  its items, outside any database transaction.
- Then one write transaction: found → `ok` and the source's title; absent →
  `missing`; source unreachable or unusable → untouched. Telemetry, so no
  `updated_*` bump.
- Returns `MappingDetail`.

## Tests

Mixed outcomes across two fake sources; an outage leaves entries alone; titles
refreshed; `updated_at` unchanged.

## Review focus

No source call inside the transaction.
