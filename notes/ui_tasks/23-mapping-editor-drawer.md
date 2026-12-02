# 23 — Mapping editor drawer

Step 4 (Mappings) · Depends on: 22, 18, 19 · Size: M

## Goal

The drawer as one form with Save and Discard, without the entries section.

## Changes

- `MappingPanel` in a `BottomPanel`, with the draft in `@mantine/form`,
  initialized from `useMapping` and reset when another mapping opens or after
  Save.
- Sections: Details (name, slug with copy), Playback (order and type with
  verbose help), Boxes (every box or chosen boxes, from `useAllDevices`;
  unknown ids as plain chips).
- Save sends the whole draft with `expected_updated_at`; Discard resets. Both
  disabled when clean.
- Closing or switching with a dirty draft asks to discard first.
- `conflict` shows a notice with Reload. Field errors land on their inputs.
- Danger zone: delete with the confirm from ui_design.md.
- `useAllDevices()` in `features/devices/api.ts`.

## Tests

Dirty tracking; Save body; discard guard on close and on switch; conflict
reload; delete.

## Review focus

The draft never resets under the user from a background refetch.
