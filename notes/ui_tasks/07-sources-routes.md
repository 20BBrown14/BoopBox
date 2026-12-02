# 07 — Sources routes

Step 2 (Sources) · Depends on: 05, 06 · Size: M

## Goal

The Sources endpoints from ui_design.md.

## Changes

- `app/routes/api/sources.py`:
  - `GET /api/sources` and `/{id}`: `sources.manage` or `mappings.edit`
    (a small `require_any_permission` dependency if one doesn't exist).
    `SourceSort`: `id`, `name`.
  - `POST`: validates type (selectable only), name, URL and settings. A
    required secret that's missing is `invalid_request` on `secret`. Inserts,
    then encrypts the secret with `source_aad(id)` in the same transaction.
  - `PATCH`: `name`, `base_url`, `settings`, `enabled`.
  - `PUT /{id}/secret`, `DELETE /{id}`.
  - `POST /{id}/check`: builds the source from the row (enabled or not) and
    calls `check()` once task 11 lands; until then it can only report a build
    failure. Returns `{ok, code}`.
- Conflicts map to `conflict` on `name` or `base_url`.
- Mount in `app/routes/api/__init__.py`; `npm run gen:api`.

## Tests

Permission matrix (manage, edit-only reads, neither); validation and conflicts;
credential never in any response; ciphertext decrypts with the source's AAD;
check works on a disabled source and returns no upstream detail.

## Review focus

The create transaction: no row is left without its secret on failure.
