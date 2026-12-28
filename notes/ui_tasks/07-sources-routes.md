# 07 — Sources routes

Step 2 (Sources) · Depends on: 05, 06 · Size: M

## Goal

The Sources endpoints from ui_design.md.

## Changes

- `app/auth/deps.py`: `require_any_permission(*permissions)` (global only).
- `SourceRegistry` gains `check(id)` (builds a fresh, uncached source from the
  live row, enabled or not, calls its `check()` if it has one, then closes
  it) and `seal_secret(id, secret)`. `get()` and `check()` share `_build`.
- `app/routes/api/sources.py`:
  - `GET /api/sources` and `/{id}`: `sources.manage` or `mappings.edit`.
    `SourceSort`: `id`, `name`.
  - `POST` (201): validates type (selectable only), name (1-64, single line),
    URL and settings. The secret is trimmed, single line, 1-1024; a required
    one that's missing is `invalid_request` on `secret`. Inserts, then
    encrypts the secret with `source_aad(id)` in the same transaction.
  - `PATCH`: `name`, `base_url`, `settings` (replaces the object), `enabled`
    and `secret`. A `base_url` that normalizes to something new needs
    `secret` in the same request, else `invalid_request` on `secret`.
  - `PUT /{id}/secret` (204), `DELETE /{id}` (204, clears the credential).
  - `POST /{id}/check`: `registry.check(id)`. Until task 11 adds `check()` to
    the adapters it can only report a build failure. Returns `{ok, code}`;
    the upstream detail is logged, never returned.
- Conflicts map to `conflict` on `name` or `base_url`.
- `SourceSummary.settings` keeps only string values, so a hand-edited row
  can't break `SourceOut`.
- Mount in `app/routes/api/__init__.py`; `npm run gen:api`.

## Tests

Permission matrix (manage, edit-only reads, neither); validation and conflicts;
credential never in any response; ciphertext decrypts with the source's AAD
and not another's; a failed encrypt leaves no row; a URL change without a new
credential is refused and changes nothing; check works on a disabled source,
closes what it built and returns no upstream detail.

## Review focus

The create transaction: no row is left without its secret on failure.
