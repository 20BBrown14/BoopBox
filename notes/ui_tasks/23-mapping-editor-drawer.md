# 23 — Mapping editor drawer

Step 4 (Mappings) · Depends on: 22, 18, 19 · Size: M

## Goal

The drawer as one form with Save and Discard, without the entries section.

## Changes

- `MappingPanel` (the shell from task 22) holds a `MappingEditor` keyed by
  mapping id and a version. The editor builds its draft in `@mantine/form`
  once, from the copy it mounts with, and saves against that copy's
  `updated_at`. Save and Reload bump the version to rebuild it; background
  refetches don't.
- Sections: Details (name, slug with copy), Playback (order and type as
  radios with one-line hints), Boxes ("Every box" or "Only these boxes"; the
  multi-select from `useAllDevices` shows only for the second, revoked boxes
  marked, unknown ids as plain chips, and the list is kept as sent).
- Save sends the whole draft with `expected_updated_at`; Discard resets. Both
  disabled when clean. A sticky bar at the bottom, then the danger zone.
- Closing or switching with a dirty draft asks to discard first
  (`confirmDiscard`); the page tracks dirtiness in a ref. `beforeunload`
  warns on reload or tab close. In-app navigation isn't guarded (see
  deferred.md).
- `conflict` shows an alert with Reload. A 404 on Save closes the drawer
  with a notice. Field errors land on their inputs; `device_ids.<i>` lands
  on the box select.
- Danger zone: delete, confirming with "Name (slug)".
- `useAllDevices()` in `features/devices/api.ts`.

## Tests

Dirty tracking; Save body; discard guard on close and on switch; conflict
reload; delete.

## Review focus

The draft never resets under the user from a background refetch.
