# 22 — Mappings list and Add modal

Step 4 (Mappings) · Depends on: 04, 16 · Size: M

## Goal

The `/mappings` list and Add modal from ui_design.md "Mappings screen".

## Changes

- `features/mappings/api.ts`: `useMappings`, `useMapping`,
  `useCreateMapping`.
- `MappingsPage`: columns name (slug under it, plain monospace text),
  entries, boxes ("All boxes", "No boxes", "N boxes"), playback ("Random ·
  One"), health badges and "Last changed" (`Timestamp`, sorts by
  `updated_at`, newest first). Search box and "Needs attention" switch
  through `useListParams` (`search: "text"`, `needs_attention: "flag"`; the
  switch writes `true` or removes it). The search box keeps its own text and
  debounces 300 ms before `setFilter`, since the hook trims what it writes.
  Default sort by name. Empty states for no mappings and for no matches.
- Health badges: "Nothing to play" when there are no entries; otherwise
  "N missing" and "N on unavailable sources" as they apply; none when
  healthy.
- `AddMappingModal`: name and optional slug, with help text. Checks both in
  the browser first (the slug is trimmed and lowercased). While the slug is
  empty, its placeholder shows the slug the server will make from the name
  (`proposeSlug`, a port of `propose_slug` tested against the same cases).
  An empty slug is sent as null; the server then proposes that slug, with a
  suffix if it's taken. Takes an optional initial slug (used by task 28). On
  create, opens the new mapping's drawer.
- `MappingPanel`: a shell drawer (name as title, health badges, slug) opened
  through router state, so create and row clicks have something to open.
  Task 23 fills it in.
- Route, nav item and `/mappings/:id` redirect behind `mappings.edit`.
- `locales/en/mappings.json`.

## Tests

List, search, filter and sort params; health badges; create opens the drawer;
taken slug lands on the slug field.

## Review focus

Slugs render as text only.
