# 12c — Background seeding

Step 3 (Browsing) · Depends on: 12b · Size: M

## Goal

After a source is added, a background job fills its item cache, so the picker
is cheap from the first use. Jobs are tracked in `source_seeds` and resume
after a restart. See ui_design.md "Seeding".

## Changes

- `seed(run)` on `MediaSource`. Jellyfin walks each root view with a
  recursive, paged query over the seed types, stores every type, and probes
  each box set whose Etag isn't cached, at most 2 requests at once. It reports
  progress through `run` and records throttling waits there. The fake reports
  its tree's size.
- `app/sources/seeder.py`: `SourceSeeder(db, registry)`, started and stopped in
  the lifespan next to the MQTT service, with at most one task per source.
  - `start()` resumes every enabled live source whose seed is `running` or
    that has no seed row. A recorded `retry_at` in the future is waited out
    first.
  - `request(id)` (re)starts a seed; `pause(id)` cancels the task and leaves
    the row `running`; `forget(id)` cancels it after a delete.
- `app/db/source_seeds.py`: start, progress, waiting, done, failed, get.
- Route triggers, each after its transaction commits: create → `request`;
  `PATCH` changing `base_url`, `settings` or the credential → `request`;
  `PUT /secret` → `request`; disable → `pause`; enable → `request` when the
  seed isn't `done`; delete → `forget` (the delete removes the seed row).
- `POST /api/sources/{id}/seed` (`sources.manage`): re-index. 202. A disabled
  source is `conflict`. The cache is kept: types never change, and box set
  answers are checked against the Etag.
- `SourceOut.seed`: `{state, started_at, finished_at, items_done, items_total,
  retry_at, error}` or null.
- `npm run gen:api`.

## Tests

Seeding the fake and Jellyfin fixtures; progress writes; resume after a
restart, including a future `retry_at`; each route trigger; pause on disable
and resume on enable; re-index; a failure stores only the error code.

## Review focus

A cancelled task never writes a final state over a newer seed.
