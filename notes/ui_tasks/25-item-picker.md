# 25 — Item picker

Step 4 (Mappings) · Depends on: 24, 13 · Size: M

## Goal

The picker modal from ui_design.md "Item picker".

## Changes

- `ItemPicker`: source select (last used kept in component state for the
  session), debounced search, browse with breadcrumb, "Load more" paging via
  `useInfiniteQuery` with `getNextPageParam` returning `next_offset`. A short
  page doesn't mean the end. When a search page has `truncated`, a note says
  there are more matches than shown and asks for more words.
- Rows: type icon, title, subtitle; Add for nodes with a `kind`; open for
  browsable ones; "Added" when the draft already holds that source and item.
- Add appends `{source_id, item, kind, title}` to the draft and keeps the
  modal open.
- Replace mode (from a missing entry): source fixed to the entry's source;
  choosing a node sets the entry's item, kind and title and closes.
- Translated labels for each `NodeType`.

## Tests

Search, browse and breadcrumb; "Load more" after a short page; the truncated
note; add and already-added; replace mode; source unavailable message.

## Review focus

Titles from the source are shown as text only.
