# 03 — `useListParams` hook

Step 1 (Sorting) · Depends on: — · Size: S

## Goal

One hook that owns a list screen's URL state: page, sort, order and filters.

## Changes

- `src/lib/listParams.ts`: `useListParams({ sorts, defaultSort, defaultOrder,
  filters, pageSize })`.
  - Reads `?page`, `?sort`, `?order` and each named filter from the search
    params. Invalid values fall back to the defaults. `defaultOrder` defaults
    to `asc`, `pageSize` to 50 (the server's default limit).
  - Filters are declared by kind: `text` (trimmed; blank is unset) or `flag`
    (`true`/`false` in the URL, a `boolean` in `query`). Unset means "all";
    filters have no defaults. No pick-one-of-several kind until a screen
    needs one.
  - Returns `page`, `sort`, `order`, `filters`, `query` (ready for `api.GET`:
    `limit`, `offset`, `sort`, `order`, set filters), `setPage(n)`,
    `setSort(sort, order)`, `setFilter(name, value | undefined)` and
    `pageSearch(n)`.
  - `setSort` takes both values so a header click is one navigation. Sort and
    order are each left out of the URL when they equal their default.
  - Setting the sort or a filter resets the page to 1.
  - Text filters replace the history entry; page, sort and flag changes push
    one. The hook writes on every call; debouncing belongs to the search box.
  - Setters keep the router state, so an open drawer stays open.
  - `pageSearch(n)` replaces `withPage` for the "past the last page" redirect,
    which stays in the pages since only they know the total.
- Folds in `pageFrom` / `withPage` from `src/lib/pageParam.ts`, which is
  removed once task 04 moves its callers.

## Tests

Parsing and fallbacks; defaults left out of the URL; page reset on sort and
filter change; push vs replace; router state kept; `pageSearch`.

## Review focus

The hook's API, since every list screen uses it.
