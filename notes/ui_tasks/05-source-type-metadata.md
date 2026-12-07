# 05 — Source type metadata and `GET /api/source-types`

Step 2 (Sources) · Depends on: — · Size: S

## Goal

Each source type describes its settings so the API can validate them and the
UI can render the form, per ui_design.md "Source adapters".

## Changes

- `app/sources/registry.py`: `SettingField(key, max_length, required=False)`
  and `SourceType(name, build, settings=(), secret_required=False,
  selectable=False)`; `register_source_type(SourceType)` (replaces
  `(name, builder)`); `source_type(name)`; `selectable_source_types()`
  (by name).
- Setting values are strings only. `validate_settings(type, raw) -> dict`:
  only known keys, required ones present, each cleaned, single-line and within
  `max_length`. Blank optional values are left out. The JSON (as stored by
  `encode_settings`, so non-ASCII counts once) is at most 4096 characters.
  Problems raise `invalid_request` on `settings.<key>`, or on `settings` for
  the total.
- Jellyfin: `user_id` (required since task 10, 64), `secret_required=True`,
  `selectable=True`. Fake: `selectable=False`.
- `app/routes/api/source_types.py`: `GET /api/source-types`
  (`sources.manage`) returning the selectable types as a plain list (not
  paged): `[{name, secret_required, settings: [{key, required, max_length}]}]`.
- `tests/conftest.py` gains `member_headers(client, *permissions)`.
- `npm run gen:api`.

## Tests

Permission; fake not listed; settings validation cases; existing registry and
stream tests still pass.

## Review focus

`SourceRegistry.get` keeps building from the same builders.
