# 39 — Rename mappings to mixes: UI

Step 8 · Depends on: 38 · Size: M

## Goal

"Mix" everywhere in the UI. See [mixes_design.md](../mixes_design.md#rename).

## Changes

- `npm run gen:api` for the new paths and schema names. The tags API's
  `mapping` field is now `mix`, and its `mapped` filter is now `has_mix`.
- `features/mappings/` → `features/mixes/`, with `Mix*` component, hook and
  query key names. Locale `mappings.json` → `mixes.json`.
- Routes `/mixes` and `/mixes/:id`. `/mappings` is gone and is Not found.
- Nav, Tags and Sources screens say "mix". The Tags filter is
  `?has_mix=false`.
- `mixes.edit` in `Permission`, labeled "Make mixes", "Create, edit and delete
  mixes." Task 44 changes the description for ownership.
- MSW handlers and tests renamed.

## Tests

The existing suite under the new names.
