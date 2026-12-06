# 11 — `Browser` protocol and the fake adapter

Step 3 (Browsing) · Depends on: 05 · Size: S

## Goal

The shared browse shape every source type implements.

## Changes

- `app/types/source.py`: `BrowseNode`, `BrowsePage`, the `NodeType` literal
  (`library`, `folder`, `artist`, `album`, `playlist`, `collection`, `track`)
  and the `Browser` protocol from ui_design.md.
- `SourceRegistry` already has a private `_build(row)` (no enabled check) and
  `check(id)` from task 07. Make `check()` part of the `Browser` protocol so
  `registry.check` always calls it, instead of looking it up with `getattr`.
- `FakeSource` implements `Browser` from an in-memory tree, so route tests
  don't need Jellyfin.

## Tests

The fake's roots, children, paging, search and lookup; `check` on a disabled
row through `registry.check`.

## Review focus

`BrowseNode` is all the UI needs and nothing source-specific leaks through.
