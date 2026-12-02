# 04 — Sortable `ResponsiveList`; users and devices pages

Step 1 (Sorting) · Depends on: 02, 03 · Size: M

## Goal

Sortable columns on desktop and a sort control on phones, used by the users
and devices pages.

## Changes

- `Column` gains `sort?: string`, the API sort field for that column.
- `ResponsiveList` takes optional `sort` and `onSortChange`.
  - From `sm` up: sortable headers are buttons with an arrow icon and
    `aria-sort`. Clicking the active column toggles the order; clicking another
    column sorts by it ascending.
  - Below `sm`: a "Sort by" select of the sortable columns and an order toggle
    above the cards.
- Users and devices pages switch to `useListParams` and pass the sort through.
  Query keys include sort and order. Defaults stay id ascending.
- Strings in `common` (`sort.by`, `sort.ascending`, `sort.descending`).

## Tests

Header click toggles and updates the URL; phone select and toggle do the same;
`aria-sort` matches; page resets to 1; the users and devices list requests
carry the params.

## Review focus

Header buttons stay accessible and don't collide with the row links.
