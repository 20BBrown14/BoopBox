# 15 — Mappings read routes

Step 4 (Mappings) · Depends on: 14 · Size: S

## Goal

`GET /api/mappings` and `GET /api/mappings/{id}`.

## Changes

- `app/routes/api/mappings.py`, `mappings.edit`. `MappingSort`; `search`
  (trimmed and NFC-normalized like the browse `search`, one line, up to 100
  characters; blank means no filter) and `needs_attention` query params.
- `MappingOut`, `MappingDetail`, `EntryOut` models. `play_order`,
  `play_type`, entry `kind` and `status` are `Literal` types.
- Mount; `npm run gen:api`.

## Tests

Permission; filters and sort pass through; unknown id is `not_found`.

## Review focus

Model field names match ui_design.md, since the UI tasks build on them.
