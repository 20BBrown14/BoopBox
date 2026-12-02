# 13 — `GET /api/sources/{id}/items`

Step 3 (Browsing) · Depends on: 07, 11 · Size: S

## Goal

The browse endpoint from ui_design.md "Browsing a source".

## Changes

- Route in `app/routes/api/sources.py`, `mappings.edit`.
- Query: `parent`, `search` (1-100 after cleaning), `limit`, `offset`. Both
  `parent` and `search` is `invalid_request`.
- Uses `SourceRegistry.get`, so disabled and deleted sources are
  `source_unavailable`.
- Wire `POST /api/sources/{id}/check` to `check()`.
- `npm run gen:api`.

## Tests

Roots, children and search through the fake; paging; permission; disabled
source; `sources.manage` alone is not enough.

## Review focus

`parent` and `search` go to the adapter as opaque strings, never into a URL
path unescaped.
