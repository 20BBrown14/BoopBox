# 17 — Mapping save repository (the diff)

Step 4 (Mappings) · Depends on: 14 · Size: M

## Goal

Apply a whole-mapping save as a diff, per ui_design.md "Saving a mapping".

## Changes

- `app/db/mappings.py`: `save(conn, mapping_id, draft, actor, now)` where
  `draft` holds `expected_updated_at`, name, play settings, box scope and the
  ordered entries. Runs inside the caller's write transaction and returns
  whether anything changed.
- Checks run before any write, in this order: `MappingMissing`; `Stale` when
  `expected_updated_at` doesn't match; then, in list order,
  `EntryProblem(index, field, message)` and `DeviceProblem(index, message)`.
  - `EntryProblem` on `id`: not a live entry of this mapping, or listed twice.
  - On `source_id`: a kept entry sending a different source ("can't be
    changed"); a new entry without one, or with an unknown or deleted source.
    A disabled source is allowed.
  - On `item`: a `(source_id, item)` pair already earlier in the list.
  - `DeviceProblem`: not a live device. Revoked is fine; repeats are ignored.
- Entries, in this order: soft-delete dropped ones; move kept entries whose
  item changes to a placeholder item (`"\x01"` plus the id, since SQLite's
  `length()` stops at a NUL); write kept
  entries' final item, kind, title and position (resetting status on item or
  kind change); insert new ones. Task 18 rejects control characters in
  `item`, so a placeholder can't collide with a real item.
- Boxes: insert and hard-delete `mapping_devices` rows to match. Rows for
  deleted boxes are removed without counting as a change.
- Playback progress: all of it when the play list (source, item, kind in
  order), `play_order` or `play_type` changes; otherwise, when `all_devices`
  is false, the rows of boxes not on the new list.
- Bumps the mapping's `updated_*` only if something changed. Name, play
  settings, `all_devices`, the box list and any entry change count.

## Tests

Each diff rule; stale; no-op leaves `updated_at` alone; status reset only on
item or kind change; progress deletion cases; the partial unique index isn't
hit when an item moves between entries in one save.

## Review focus

Ordering of soft-deletes before inserts, so a removed-then-re-added item
doesn't trip `mapping_entries_item`.
