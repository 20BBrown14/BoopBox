# 44 — Tags for the server owner only

Step 8 · Depends on: 40 · Size: S

## Goal

The Tags screen is the server owner's only, with no permission to grant. See
[mixes_design.md](../mixes_design.md#tags).

## Changes

- Server: no `tags.view`; both tag routes are 403 for anyone but the server
  owner.
- UI: an `ownerOnly` nav item and a `RequireOwner` route guard for `/tags` and
  `/tags/:id`.
- "Make mixes" gets the ownership description: "Create mixes, and edit, copy
  and delete your own."

## Tests

The tag routes refuse a user holding every permission. The nav and the routes
hide Tags from a user holding every permission.
