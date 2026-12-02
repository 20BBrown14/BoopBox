# 03 — `useListParams` hook

Step 1 (Sorting) · Depends on: — · Size: S

## Goal

One hook that owns a list screen's URL state: page, sort, order and filters.

## Changes

- `src/lib/listParams.ts`: `useListParams({ sorts, defaultSort, defaultOrder,
  filters })`.
  - Reads `?page`, `?sort`, `?order` and each named filter from the search
    params. Invalid values fall back to the defaults.
  - Returns the parsed values, `query` (ready for `api.GET`: `limit`,
    `offset`, `sort`, `order`, filters), and setters.
  - Setting the sort, order or a filter resets the page to 1. Default values
    are removed from the URL.
  - Setters keep the router state, so an open drawer stays open.
- Folds in `pageFrom` / `withPage` from `src/lib/pageParam.ts`, which is
  removed once task 04 moves its callers.

## Tests

Parsing and fallbacks; defaults left out of the URL; page reset on sort and
filter change; router state kept.

## Review focus

The hook's API, since every list screen uses it.
