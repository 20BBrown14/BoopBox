# 28 — Tags screen and Set up

Step 5 (Tags) · Depends on: 27, 22 · Size: M

## Goal

The `/tags` screen from ui_design.md "Tags screen".

## Changes

- `features/tags/api.ts`: `useTags`, `useTag`.
- `TagsPage`: UID, last slug, mapping column, last seen (box name from
  `useAllDevices`, else the id, and time). All / Not set up filter through
  `useListParams` as `mapped: "flag"` (Not set up is `false`, All unsets it).
  Default sort last seen, newest first.
- `TagPanel`: Sightings and Mapping sections. "Open mapping" navigates to
  `/mappings` with that mapping open. "Set up" opens `AddMappingModal` with
  the slug filled in, then the new mapping's drawer.
- Route, nav item and `/tags/:id` redirect behind `mappings.edit`.
- `locales/en/tags.json`, including help text on what an unmapped tag is and
  why some tags aren't BoopBox tags.

## Tests

Filter and sort params; mapping column states; Set up flow ends with the
mapping drawer open; slugs rendered as text.

## Review focus

Saving a mapping refreshes the tags list.
