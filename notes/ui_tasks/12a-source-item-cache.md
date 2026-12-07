# 12a — Persistent source item cache

Step 3 (Browsing) · Depends on: 12 · Size: M

## Goal

The Jellyfin id → type cache and the box set audio answers survive restarts,
so a seeded source stays cheap to browse. See ui_design.md "Seeding" and
data_design.md "Source item cache".

## Changes

- Schema version 2, the first migration (`MIGRATIONS[2]`). It creates
  `source_items` and `source_seeds`; a version 1 database upgrades at startup.
- `app/db/source_items.py`: read types and box set answers for a list of ids,
  upsert types, upsert box set answers, drop one item, clear a source.
  Upserting a type never touches the box set columns.
- `app/sources/cache.py`: an `ItemCache` protocol, `MemoryItemCache` (the
  default when `JellyfinSource` is built directly, as in unit tests) and
  `DbItemCache(db, source_id)`.
- `SourceBuilder` gains a fourth argument, the source's `ItemCache`. The
  registry passes a `DbItemCache`. Test builders take and ignore it.
- `JellyfinSource` reads and writes through the cache instead of its dicts.
  One page is one read and one write.
- Clearing: the `PATCH` that changes `base_url` and the soft delete clear the
  source's `source_items` rows in the same transaction. A `user_id` or
  credential change keeps them, since types and audio answers don't depend on
  the user.

## Tests

Migration from a version 1 database; create-from-scratch matches the
migrated schema; repository upserts and the box set columns surviving a type
upsert; clearing on URL change and on delete; a second `JellyfinSource` on the
same `DbItemCache` needs no lookups or probes.

## Review focus

The migration and `tables.py` describe the same two tables.
