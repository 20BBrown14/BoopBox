# 17 — Mapping save repository (the diff)

Step 4 (Mappings) · Depends on: 14 · Size: M

## Goal

Apply a whole-mapping save as a diff, per ui_design.md "Saving a mapping".

## Changes

- `app/db/mappings.py`: `save(conn, mapping_id, draft, actor, now)` where
  `draft` holds name, play settings, box scope and the ordered entries.
  Runs inside the caller's write transaction.
- Raises `Stale` when `expected_updated_at` doesn't match, and
  `EntryProblem(index, field, message)` for an unknown entry id, a changed
  source, a dead source or a duplicate pair.
- Entries: update kept ones (resetting status on item or kind change),
  insert new ones, soft-delete dropped ones, rewrite positions.
- Boxes: insert and hard-delete `mapping_devices` rows to match.
- Playback progress deleted per the rules in ui_design.md.
- Bumps the mapping's `updated_*` only if something changed.

## Tests

Each diff rule; stale; no-op leaves `updated_at` alone; status reset only on
item or kind change; progress deletion cases; the partial unique index isn't
hit when an item moves between entries in one save.

## Review focus

Ordering of soft-deletes before inserts, so a removed-then-re-added item
doesn't trip `mapping_entries_item`.
