# 11 — `Browser` protocol and the fake adapter

Step 3 (Browsing) · Depends on: 05 · Size: S

## Goal

The shared browse shape every source type implements.

## Changes

- `app/types/source.py`:
  - `BrowseNode` and `BrowsePage` (`items`, `next_offset`, `truncated`) as
    frozen dataclasses, like `Range`. Task 13 maps them onto Pydantic
    response models.
  - `NodeType` (`library`, `folder`, `artist`, `album`, `playlist`,
    `collection`, `track`) and the node kind (`item`, `collection`) as
    `Literal`s, like `UserStatus`.
  - The `Browser` protocol from ui_design.md, and
    `MediaSource(Source, Browser, Protocol)`.
- `SourceRegistry._build` and `get` return `MediaSource`. `check()` is part of
  `Browser`, so `registry.check` calls it directly instead of through
  `getattr`. `aclose` stays a `getattr` call.
- `FakeSource` implements `Browser`:
  - `check()` raises `fail_with` when it's set, and otherwise does nothing.
  - A tree passed as `FakeSource(tree=...)`, with a small built-in default
    that `_build_fake` uses, so route tests reach it through the registry. The
    default has a library, a folder, an artist, an album with 7 tracks (pages
    at `limit=3`), a playlist and a collection, plus one node the fake drops
    from its page to give a short page that isn't the last.
  - `search` matches titles case-insensitively and sets `truncated` at a cap.
  - `lookup` returns the ids it knows.
- The `_Checked` subclass in `test_sources_api.py` keeps working unchanged.

## Tests

The fake's roots, children, paging (`next_offset`, including a page the fake
shortens by dropping nodes), search with `truncated`, and lookup with an
unknown id; `check` with and without `fail_with`; `check` on a disabled row
through `registry.check`.

## Review focus

`BrowseNode` is all the UI needs and nothing source-specific leaks through.
