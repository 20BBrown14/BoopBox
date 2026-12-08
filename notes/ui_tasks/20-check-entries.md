# 20 — `POST /api/mappings/{id}/check`

Step 4 (Mappings) · Depends on: 11, 15 · Size: S

## Goal

Re-check a mapping's entries against their sources.

## Changes

- Group live entries by usable source; call each source's `lookup()` with
  its items in parallel (`asyncio.gather`), outside any database
  transaction. A `SourceError` is logged and leaves that source's entries
  alone.
- Then one write transaction: found → `ok` and the source's title (line
  breaks as spaces, NFC, cut to 256; a blank one leaves the title alone);
  absent → `missing`; source unreachable or unusable → untouched. Only
  entries still live with the item that was looked up are written. A found
  item is `ok` even if its kind differs. Telemetry, so no `updated_*` bump.
- Returns `MappingDetail`.

## Tests

Mixed outcomes across two fake sources; an outage leaves entries alone; titles
refreshed; `updated_at` unchanged.

## Review focus

No source call inside the transaction.
