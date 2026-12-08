# 24 — Entries section

Step 4 (Mappings) · Depends on: 23, 20 · Size: M

## Goal

Edit the entry list inside the draft.

## Changes

- `EntriesSection` in `MappingEditor`, editing the draft's `entries` (full
  `EntryOut` rows today; `saveBody` maps them to `{id, item, kind, title}`, so
  new rows need `source_id` added there). Ordered rows with title (or item
  id), source name, type icon, status badge (unknown, ok, missing, source
  unavailable).
- Row actions: move up, move down, remove. "Replace" on missing rows is wired
  in task 25.
- Empty state says the tag plays nothing until an entry is added.
- "Check entries" calls `/check`; disabled while the draft is dirty, with a
  tooltip saying to save first.
- Server errors on `entries.<index>.<field>` show on that row.

## Tests

Reorder and remove change the Save body; check refreshes statuses; row
errors; keyboard access to the move buttons.

## Review focus

Row keys are stable for new entries without an id.
