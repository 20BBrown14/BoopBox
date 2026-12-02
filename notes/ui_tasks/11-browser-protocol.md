# 11 — `Browser` protocol and the fake adapter

Step 3 (Browsing) · Depends on: 05 · Size: S

## Goal

The shared browse shape every source type implements.

## Changes

- `app/types/source.py`: `BrowseNode`, `BrowsePage`, the `NodeType` literal
  (`library`, `folder`, `artist`, `album`, `playlist`, `collection`, `track`)
  and the `Browser` protocol from ui_design.md.
- `SourceRegistry.build(row)`: builds a source from a row without the enabled
  check, for `check` and tests. `get` uses it.
- `FakeSource` implements `Browser` from an in-memory tree, so route tests
  don't need Jellyfin.

## Tests

The fake's roots, children, paging, search and lookup; `build` on a disabled
row.

## Review focus

`BrowseNode` is all the UI needs and nothing source-specific leaks through.
