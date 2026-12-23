# 39 — Rename mappings to mixes: UI

Step 8 · Depends on: 38 · Size: M

## Goal

"Mix" everywhere in the UI. See [mixes_design.md](../mixes_design.md#rename).

## Changes

- `npm run gen:api` for the new paths and schema names. The tags API's
  `mapping` field is now `mix`, and its `mapped` filter is now `has_mix`.
- `features/mappings/` → `features/mixes/`, with `Mix*` component, hook and
  query key names. Locale `mappings.json` → `mixes.json`.
- Routes `/mixes` and `/mixes/:id`; `/mappings` and `/mappings/:id` redirect,
  keeping the open item.
- Nav, Tags screen and permission labels say "mix". `mixes.edit` in
  `Permission`, labeled "Make mixes".
- MSW handlers and tests renamed.

## Tests

The redirects. The rest is the existing suite under the new names.
