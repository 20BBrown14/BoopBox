# 13 — `GET /api/sources/{id}/items`

Step 3 (Browsing) · Depends on: 07, 11 · Size: S

## Goal

The browse endpoint from ui_design.md "Browsing a source".

## Changes

- Route in `app/routes/api/sources.py`, `mappings.edit`.
- Query: `parent` (1-256, one line), `search` (1-100 after cleaning),
  `limit`, `offset`. Both `parent` and `search` is `invalid_request`.
- An unknown or deleted source id is `not_found`. `SourceRegistry.get` makes a
  disabled source `source_unavailable`. An unknown `parent` is
  `item_unavailable`. Errors carry only the code; detail is logged.
- `BrowseNodeOut` and `BrowsePageOut` response models.
- `npm run gen:api`.

## Tests

Roots, children and search through the fake; paging through `next_offset`,
including a short page that isn't the last; `truncated`; permission; disabled
source; `sources.manage` alone is not enough.

## Review focus

`parent` and `search` go to the adapter as opaque strings, never into a URL
path unescaped.
