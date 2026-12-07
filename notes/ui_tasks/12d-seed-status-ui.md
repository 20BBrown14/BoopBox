# 12d — Index status in the source drawer

Step 3 (Browsing) · Depends on: 12c, 09 · Size: S

## Goal

The source drawer shows how far indexing has got and can start it again.

## Changes

- The Status section shows the seed:
  - running: "Indexing: 120 of 1,500 items" with a progress bar;
  - waiting: "Waiting: the server asked BoopBox to retry at <time>";
  - done: "Indexed <time>";
  - failed: "Indexing failed" with the error text;
  - none: "Not indexed yet".
- A "Re-index" button (`sources.manage`), disabled while a seed is running and
  on a disabled source.
- While the seed is running, the source query refetches every 2 seconds.
- MSW handlers and fixtures gain `seed`.

## Tests

Each state's text; Re-index sends the request and shows running; polling
stops when the seed finishes.

## Review focus

Times use the shared date formatting; hints describe what indexing does.
