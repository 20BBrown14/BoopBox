# 12 — Jellyfin browser

Step 3 (Browsing) · Depends on: 10, 11 · Size: M

## Goal

`JellyfinSource` implements `Browser` using the queries from task 10.

## Changes

- `check`, `roots`, `children`, `search`, `lookup` in
  `app/sources/jellyfin.py`.
- Map Jellyfin types onto `NodeType` and `kind` per ui_design.md; drop
  everything else.
- `subtitle`: album artist for albums, artist and album for tracks.
- Errors go through `_raise_for_status` / `_connection_error`.
- Fix `members()` for playlists if task 10 found it needed.

## Tests

Against the task 10 fixtures through a mock transport, as `test_jellyfin.py`
does: each method, the type mapping, paging totals, a missing id in lookup,
401 and connection errors.

## Review focus

No upstream detail in anything that reaches the client.
