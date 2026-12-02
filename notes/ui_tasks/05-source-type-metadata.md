# 05 — Source type metadata and `GET /api/source-types`

Step 2 (Sources) · Depends on: — · Size: S

## Goal

Each source type describes its settings so the API can validate them and the
UI can render the form, per ui_design.md "Source adapters".

## Changes

- `app/sources/registry.py`: `SettingField` and `SourceType`;
  `register_source_type(SourceType)`; `source_type(name)`;
  `selectable_source_types()`.
- `validate_settings(type, raw) -> dict`: only known keys, required ones
  present, each cleaned and within `max_length`, the JSON at most 4096
  characters. Problems raise `invalid_request` on `settings.<key>`.
- Jellyfin: `user_id` (optional, 64), `secret_required=True`,
  `selectable=True`. Fake: `selectable=False`.
- `app/routes/api/source_types.py`: `GET /api/source-types`
  (`sources.manage`) returning the selectable types.
- `npm run gen:api`.

## Tests

Permission; fake not listed; settings validation cases; existing registry and
stream tests still pass.

## Review focus

`SourceRegistry.get` keeps building from the same builders.
