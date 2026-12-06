# 04 — Sortable `ResponsiveList`; users and devices pages

Step 1 (Sorting) · Depends on: 02, 03 · Size: M

## Goal

Sortable columns on desktop and a sort control on phones, used by the users
and devices pages.

## Changes

- `Column` gains `sort?: { field, firstOrder? }`: the API sort field for that
  column and the order its first click picks (`asc` unless set; date columns
  use `desc`). `Column` and `ResponsiveList` take the sort field type as a
  second generic.
- `ResponsiveList` takes optional `sort`, `defaultSort` and `onSortChange`
  (all three, or no sorting).
  - From `sm` up: sortable headers are `UnstyledButton`s with an arrow icon
    (up-down icon when inactive). Only the active header has `aria-sort`.
    Clicking a header cycles first order → other order → `defaultSort`.
  - Below `sm`: a "Sort by" select of the sortable columns and an order toggle
    above the cards. The select starts with "Default order" when the default
    field isn't a column. Picking a column uses its first order. Hidden when
    the list is empty.
- Users and devices pages switch to `useListParams` and pass the sort through.
  The "past the last page" redirect uses `pageSearch`; `src/lib/pageParam.ts`
  is deleted. Defaults stay id ascending.
  - Users: Name (`display_name`) and Last login (`last_login_at`, newest
    first).
  - Devices: Name (`name`) and Last seen (`last_seen_at`, newest first).
- `useUsers` / `useDevices` take the generated query type for their endpoint
  (`UserListQuery`, `DeviceListQuery` in `api/queryKeys.ts`), which also keys
  the cache. `PageParams` is gone.
- The MSW users and devices handlers sort like the server (`test/handlers/
  sort.ts`), defaulting to id.
- Strings in `common` (`sort.by`, `sort.default`, `sort.ascending`,
  `sort.descending`).

## Tests

Header click cycle; `aria-sort` matches; phone select options, picks and
order toggle; no controls without `onSortChange` or rows; the users and
devices pages send the params, put them in the URL and go back to page 1.

## Review focus

Header buttons stay accessible and don't collide with the row links.
