# 44 — Tags behind `tags.view`

Step 8 · Depends on: 40 · Size: S

## Goal

The Tags screen is an admin view. See
[mixes_design.md](../mixes_design.md#tags).

## Changes

- `tags.view` in `Permission`, the nav item and the route. Until then the UI
  still gates Tags on `mixes.edit`, so only the server owner can use it.
- "Set up" needs `mixes.edit`; "Open mix" opens the drawer read-only when the
  user can't edit it.
- "See tags" label and description in the `permissions` namespace, and the
  ownership description for "Make mixes": "Create mixes, and edit, copy and
  delete your own."

## Tests

Nav and route by permission, Set up hidden without `mixes.edit`, Open mix on
another user's mix.
