# Media milestone — task list

The media milestone from [ui_design.md](../ui_design.md), broken into
review-sized tasks. Each task has its own file in this folder (`NN-name.md`)
with its goal, changes, tests and the points worth checking in review.

## How the tasks are shaped

- **One concern per task**, sized to review in one sitting. S is roughly under
  200 changed lines, M under 500.
- **Complete for code review, not necessarily runnable.** A server task comes
  with its pytest tests; a frontend task comes with its Vitest tests against MSW
  mocks. A screen can land before the server route it calls is deployed.
- **Server tasks** go through the repository layer (`app/db/*`), raise
  `ApiError`, validate with `app/validation.py`, and test with `TestClient` and
  the `tests/conftest.py` helpers.
- **Frontend tasks** put every string in a translation file, use the generated
  API types (rerun `npm run gen:api` when a route changes), name multi-word
  query keys in plain English, and add typed MSW handlers under `src/test/handlers`.
- **Comments** only where a decision is unusual, never about planning sessions.
- **Order.** Numbers give a valid order. Within a step, frontend tasks can start
  once their server dependencies have been reviewed.

## Tasks

| Done | # | Task | Step | Depends on | Size |
|------|---|------|------|------------|------|
| [x] | 01 | Sort helper and repository ordering | 1 Sorting | — | S |
| [x] | 02 | Sorting on the users and devices lists | 1 | 01 | S |
| [x] | 03 | `useListParams` hook | 1 | — | S |
| [x] | 04 | Sortable `ResponsiveList`; users and devices pages | 1 | 02, 03 | M |
| [x] | 05 | Source type metadata and `GET /api/source-types` | 2 Sources | — | S |
| [x] | 06 | Sources repository | 2 | 01 | M |
| [x] | 07 | Sources routes | 2 | 05, 06 | M |
| [x] | 08 | Sources list and Add modal | 2 | 04, 07 | M |
| [x] | 09 | Source drawer | 2 | 08 | M |
| [x] | 10 | Spike: Jellyfin browse queries | 3 Browsing | — | S |
| [x] | 11 | `Browser` protocol and the fake adapter | 3 | 05 | S |
| [x] | 12 | Jellyfin browser | 3 | 10, 11 | M |
| [x] | 12a | Persistent source item cache | 3 | 12 | M |
| [x] | 12b | Filling pages and retrying throttled requests | 3 | 12a | M |
| [x] | 12c | Background seeding | 3 | 12b | M |
| [x] | 12d | Index status in the source drawer | 3 | 12c, 09 | S |
| [x] | 13 | `GET /api/sources/{id}/items` | 3 | 07, 11 | S |
| [x] | 14 | Mappings read repository | 4 Mappings | 01 | M |
| [x] | 15 | Mappings read routes | 4 | 14 | S |
| [x] | 16 | `POST /api/mappings` | 4 | 15 | M |
| [x] | 17 | Mapping save repository (the diff) | 4 | 14 | M |
| [x] | 18 | `PUT /api/mappings/{id}` | 4 | 16, 17 | S |
| [x] | 19 | `DELETE /api/mappings/{id}` | 4 | 15 | S |
| [x] | 20 | `POST /api/mappings/{id}/check` | 4 | 11, 15 | S |
| [x] | 21 | `POST /api/mappings/{id}/write-tag` | 4 | 15 | S |
| [x] | 22 | Mappings list and Add modal | 4 | 04, 16 | M |
| [x] | 23 | Mapping editor drawer | 4 | 22, 18, 19 | M |
| [x] | 24 | Entries section | 4 | 23, 20 | M |
| [x] | 25 | Item picker | 4 | 24, 13 | M |
| [x] | 26 | Write to tag in the editor | 4 | 23, 21 | S |
| [x] | 27 | Tags repository and routes | 5 Tags | 01 | M |
| [x] | 28 | Tags screen and Set up | 5 | 27, 22 | M |
| [x] | 29 | README, deferred.md and data_design.md | 6 Docs | all | S |

## Box status and controls

From [box_control_design.md](../box_control_design.md). Same task shape as
above; the firmware task is checked on the box instead of with tests.

| Done | # | Task | Step | Depends on | Size |
|------|---|------|------|------------|------|
| [x] | 30 | Box status: topic, store and device reads | 7 Status and controls | — | M |
| [x] | 31 | Command registry, `device.manage` and the commands route | 7 | 30 | M |
| [ ] | 32 | Firmware: status, last will and the control commands | 7 | 30, 31 | M |
| [x] | 33 | Mock box: status and control commands | 7 | 30, 31 | S |
| [x] | 34 | Status in the device drawer and list | 7 | 30 | M |
| [x] | 35 | Controls in the device drawer | 7 | 31, 34 | S |
| [x] | 36 | "Administer box" in the permissions editor | 7 | 31 | S |
| [x] | 37 | Docs for box status and controls | 7 | 30–36 | S |

## Mixes

From [mixes_design.md](../mixes_design.md). Same task shape as above.

| Done | # | Task | Step | Depends on | Size |
|------|---|------|------|------------|------|
| [x] | 38 | Rename mappings to mixes: server | 8 Mixes | — | L |
| [x] | 39 | Rename mappings to mixes: UI | 8 | 38 | M |
| [x] | 40 | Mix ownership, sharing and `tags.view`: server | 8 | 38 | L |
| [x] | 41 | Copying a mix: server | 8 | 40 | S |
| [ ] | 42 | Mixes list for everyone | 8 | 39, 40 | M |
| [ ] | 43 | Mix drawer: read-only, public, copy and owner | 8 | 41, 42 | M |
| [ ] | 44 | Tags behind `tags.view` | 8 | 40 | S |
| [ ] | 45 | Docs for mixes | 8 | 38–44 | S |
