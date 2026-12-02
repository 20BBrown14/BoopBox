# 15 — Mappings read routes

Step 4 (Mappings) · Depends on: 14 · Size: S

## Goal

`GET /api/mappings` and `GET /api/mappings/{id}`.

## Changes

- `app/routes/api/mappings.py`, `mappings.edit`. `MappingSort`; `search`
  (up to 100 after cleaning) and `needs_attention` query params.
- `MappingOut`, `MappingDetail`, `EntryOut` models.
- Mount; `npm run gen:api`.

## Tests

Permission; filters and sort pass through; unknown id is `not_found`.

## Review focus

Model field names match ui_design.md, since the UI tasks build on them.
