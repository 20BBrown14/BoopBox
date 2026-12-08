# 22 — Mappings list and Add modal

Step 4 (Mappings) · Depends on: 04, 16 · Size: M

## Goal

The `/mappings` list and Add modal from ui_design.md "Mappings screen".

## Changes

- `features/mappings/api.ts`: `useMappings`, `useMapping`,
  `useCreateMapping`.
- `MappingsPage`: columns name (slug under it), entries, boxes, playback,
  health badge. Search box and "Needs attention" switch through
  `useListParams` (`search: "text"`, `needs_attention: "flag"`). The search
  box keeps its own text and debounces before `setFilter`, since the hook
  trims what it writes. Default sort by name.
- `AddMappingModal`: name and optional slug, with help text. A blank slug can
  be sent as is; the server then proposes one from the name. Takes an
  optional initial slug (used by task 28). On create, opens the new mapping's
  drawer.
- Route, nav item and `/mappings/:id` redirect behind `mappings.edit`.
- `locales/en/mappings.json`.

## Tests

List, search, filter and sort params; health badges; create opens the drawer;
taken slug lands on the slug field.

## Review focus

Slugs render as text only.
