# 06 — Sources repository

Step 2 (Sources) · Depends on: 01 · Size: M

## Goal

Read and write functions for `media_sources` in `app/db/sources.py`.

## Changes

- `SourceSummary` (no secret): the `SourceOut` fields from ui_design.md
  including `secret_set` and `entry_count`.
- `entry_count` counts live entries on mappings that use the source.
  Mappings are hard-deleted, so every entry row belongs to a live mapping.
- `list_sources(conn, *, limit, offset, sort)` and `count_sources`; sort
  columns `id` and `name` (`name_key`). `name_key(name)` is NFC + casefold.
- `get_summary`, `create` (returns the id), `update_source` (named so it
  doesn't shadow SQLAlchemy's `update`; applies only what differs, like
  `update_device`), `soft_delete`. Writes stamp `updated_*`; `create` stamps
  `created_*`. `soft_delete` also clears `secret_encrypted`: a deleted source
  is never used again.
- `NameTaken` and `EndpointTaken`, raised from the two partial unique indexes.
- `set_secret(conn, id, ciphertext, *, actor, now)`; `actor` is `None` from
  the CLI.
- `app/sources/urls.py`: `normalize_base_url(raw)` raising `BaseUrlProblem`.
  Lowercases scheme and host, drops the default port (80/443) and trailing
  slashes, keeps the path. Rejects whitespace or control characters, any `?`
  or `#`, schemes other than http/https, userinfo, a missing host, a bad port
  and over 2048 characters. Non-ASCII hosts are kept as typed.

## Tests

Each function; both conflicts, including after a delete freeing the name;
`entry_count` ignores soft-deleted entries; URL normalization and rejection
cases.

## Review focus

No query returns `secret_encrypted` except `get`, which the registry uses.
