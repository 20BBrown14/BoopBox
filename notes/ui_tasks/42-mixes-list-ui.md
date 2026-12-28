# 42 — Mixes list for everyone

Step 8 · Depends on: 39, 40 · Size: M

## Goal

Every user can browse mixes, split into Mine, Shared and All. See
[mixes_design.md](../mixes_design.md#mixes-list).

## Changes

- `npm run gen:api`.
- Nav item and route without a permission.
- Segmented Mine / Shared / All in the URL, All for the server owner only, and
  the default by permission.
- Owner column on Shared and All, sortable (`sort=owner` on the server), and
  a Public badge on Mine and All.
- "Add mix" needs `mixes.edit`.

## Tests

Each view's request and columns, the default per user, All hidden for others,
and the add button by permission.
