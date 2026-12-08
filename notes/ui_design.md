# BoopBox Server — UI Design: Media milestone

Planning doc for the second UI milestone: media sources, mappings and tags.
Builds on [data_design.md](data_design.md), which is the spec for every table
named here. The admin foundation (users, invites, permissions, devices, server
settings) has shipped and its conventions carry over unchanged. Items left out
are tracked in [deferred.md](deferred.md).

## Table of contents

- [Scope](#scope)
- [Decisions](#decisions)
- [Terminology](#terminology)
- [List sorting](#list-sorting)
- [Source adapters](#source-adapters)
  - [Jellyfin queries](#jellyfin-queries)
  - [Seeding](#seeding)
- [Endpoints](#endpoints)
  - [Source types](#source-types)
  - [Sources](#sources)
  - [Browsing a source](#browsing-a-source)
  - [Mappings](#mappings)
  - [Tags](#tags)
- [Saving a mapping](#saving-a-mapping)
- [Screens](#screens)
  - [Navigation](#navigation)
  - [Sources screen](#sources-screen)
  - [Mappings screen](#mappings-screen)
  - [Item picker](#item-picker)
  - [Tags screen](#tags-screen)
- [Frontend structure](#frontend-structure)
- [Testing](#testing)
- [Implementation order](#implementation-order)
- [Open questions](#open-questions)

## Scope

- **Sorting** for every paginated list, through one reusable server helper and
  one reusable UI hook. Users and devices lists get it too.
- **Media sources:** add, edit, enable/disable, replace the credential, check
  the connection, delete.
- **Source adapters:** a per-type layer that describes a type's settings and
  browses its library in one shared shape.
- **Mappings:** create, edit as one saved unit (name, playback, boxes and the
  entry list), delete, re-check entry health, write the slug onto a tag.
- **Item picker:** search and browse a source to add entries.
- **Tags:** list of tags seen, filter to unmapped ones, set up a mapping from a
  tag.

Not in this milestone: the boop history screen, artwork from sources,
drag-and-drop reordering, play from the UI (see deferred.md).

## Decisions

| Topic | Choice |
|-------|--------|
| UI term for a slug's play list | "Mapping", matching the code and `mappings.edit` |
| List order | API default is id ascending; the UI may pass `sort` and `order` |
| Sort scope | every paginated list, including users and devices |
| Mapping editing | one form for the whole mapping, one Save, one `PUT` |
| Concurrent edits | the `PUT` carries `expected_updated_at`; a stale one is `conflict` |
| Entry reordering | up and down buttons; no drag-and-drop dependency |
| Browsing sources | per-type adapters behind one `Browser` protocol |
| Source form | rendered from type metadata, like the server settings form |
| Mappings, Tags, picker | need `mappings.edit`; no read-only view |
| Source list (read) | `sources.manage` or `mappings.edit` |
| Source writes | `sources.manage` |
| Write to tag | `mappings.edit` plus `device.control` on the chosen box |
| Landing page | `/` stays `/devices` |

## Terminology

| Term | Meaning |
|------|---------|
| **Source** | a row in `media_sources`: one configured backend, such as one Jellyfin server |
| **Source type** | the kind of backend (`jellyfin`), with its own adapter |
| **Adapter** | the code for one source type: building it, describing its settings, playing and browsing |
| **Mapping** | a slug and what it plays (`mappings` plus its boxes and entries) |
| **Entry** | one row of a mapping's play list: one item or one collection on one source |
| **Item** | something a source can play directly, such as a track |
| **Collection** | something a source expands to items at play time: album, playlist, box set |
| **Tag** | a physical NFC tag a box has read (`tags` table) |
| **Unmapped tag** | a tag whose last slug matches no mapping |

"Collection" always means the source-side group, never a mapping.

## List sorting

Every paginated list endpoint takes two optional query parameters.

| Param | Values | Default |
|-------|--------|---------|
| `sort` | the endpoint's sort fields | `id` |
| `order` | `asc`, `desc` | `asc` |

- **Server helper.** `app/routes/api/sorting.py` provides
  `sort_params(name, fields)`, which builds a FastAPI dependency whose `sort`
  is a string enum of `fields`. Each endpoint gets its own enum
  (`TagSort`, `MappingSort`), so the generated TypeScript types only allow
  valid fields. Unknown values are a 422 from FastAPI, mapped to
  `invalid_request` on `sort` by the existing handler.
- **Repository side.** List functions take a `Sort(field, descending)` and a
  column map. `apply_sort(select, sort, columns, id_column)` orders by the
  chosen column, `NULLS LAST` in both directions, then by id in the same
  direction, so paging is stable when values tie.
- **Text sorts are case-insensitive** through `lower()`, which folds ASCII only.
  Sources sort on `name_key`, which is fully case-folded. Non-ASCII names in
  other lists sort by code point after folding ASCII. Accepted for now.
- **UI hook.** `useListParams({ sorts, defaultSort, defaultOrder, filters })`
  reads and writes `?page`, `?sort`, `?order` and any filters in the URL.
  Filters are `text` or `flag`. Invalid values fall back to the defaults, and
  defaults are left out of the URL. Changing the sort or a filter resets the
  page to 1. Text filters replace the history entry; the rest push.
  It replaces the current `pageFrom`/`withPage` use in the users and devices
  pages.
- **`ResponsiveList`** gains an optional `sort: { field, firstOrder? }` on a
  column, plus `sort`, `defaultSort` and `onSortChange` props. From `sm` up,
  sortable headers are buttons, and only the active one has `aria-sort`.
  Clicking a header cycles its first order (`asc` unless the column says
  `desc`, as date columns do), then the other order, then the list's default.
  Below `sm`, a "Sort by" select and an order toggle sit above the cards. The
  select starts with "Default order" when the default sort isn't a column.
- **UI defaults.** The API default stays id. The UI picks its own default per
  screen: users and devices keep id, sources and mappings sort by name, tags by
  last seen, newest first.

Sort fields per list:

| List | Fields |
|------|--------|
| `GET /api/users` | `id`, `display_name`, `last_login_at` |
| `GET /api/devices` | `id`, `name` (friendly name, falling back to id), `last_seen_at` |
| `GET /api/sources` | `id`, `name` |
| `GET /api/mappings` | `id`, `name`, `slug`, `updated_at` |
| `GET /api/tags` | `id`, `first_seen_at`, `last_seen_at`, `last_slug` |

Browse results from a source are not sortable. They come in the source's own
order, which the adapter picks.

## Source adapters

Each source type registers one adapter description with the source registry.
Each source type registers one `SourceType` with the source registry through
`register_source_type`.

```python
@dataclass(frozen=True)
class SettingField:
    key: str                  # key in media_sources.settings
    required: bool
    max_length: int

@dataclass(frozen=True)
class SourceType:
    name: str                 # 'jellyfin'
    settings: tuple[SettingField, ...]
    secret_required: bool
    selectable: bool          # False hides it from the UI and the API (the test fake)
    build: SourceBuilder
```

A built source implements the existing `Source` protocol (play, duration,
members) and a new `Browser` protocol:

```python
class Browser(Protocol):
    async def check(self) -> None: ...
    async def roots(self) -> list[BrowseNode]: ...
    async def children(self, parent: str, limit: int, offset: int) -> BrowsePage: ...
    async def search(self, query: str, limit: int, offset: int) -> BrowsePage: ...
    async def lookup(self, items: list[str]) -> dict[str, BrowseNode]: ...
```

- **`BrowseNode`** is the shared shape every adapter returns:
  `id`, `title`, `subtitle` (artist or album, or null), `type`, `kind`,
  `browsable`.
- **`BrowsePage`** is `{items, next_offset, truncated}`. `next_offset` is the
  offset to ask for next, or null at the end. It's an upstream offset, so it
  can be more than `offset + len(items)` when the adapter dropped nodes from a
  page. `truncated` is true when the adapter stopped at a cap and there are
  matches it can't page to (Jellyfin search). There's no `total`, because
  neither filtered pages nor Jellyfin search have a correct one.
- **`type`** is a fixed vocabulary the UI translates and draws icons for:
  `library`, `folder`, `artist`, `album`, `playlist`, `collection`, `track`.
  Adapters map their own types onto it and drop anything that can't be played
  or browsed to playable things (videos, photos).
- **`kind`** is what adding the node creates: `item`, `collection`, or null for
  a node that can only be browsed (a library, an artist). The user never picks
  the kind; the adapter decides it.
- **`check()`** contacts the source and raises `SourceError` if it can't serve
  (unreachable, bad credential).
- **`lookup()`** returns the nodes it found; an id that's absent is missing.
  It backs re-checking entry health and refreshing cached titles.
- **Errors** use the existing vocabulary. Upstream detail stays in
  `log_detail` and never reaches the client.
- **Settings validation.** The API validates `settings` against the type's
  fields: only known keys, required ones present, lengths within
  `max_length`, and the whole JSON within 4096 characters.

### Jellyfin queries

Found against Jellyfin 12.4.0 with an API key (task 10). The trimmed responses
are in `server/tests/fixtures/jellyfin/`. The API spec is
`.kiro/api_specs/jellyfin-openapi-stable(2).json`.

**`user_id` is required.** An API key has no user, and several queries only
work with a `userId`: `/UserViews`, `/Playlists/{id}/Items`, `/Items/{id}`,
`GET /Playlists/{id}`, and the direct children of a playlist or box set. Without
one, a playlist comes back sorted by name, not in playlist order, and no
`sortBy` value fixes that. Every browse query sends `userId`,
`enableImages=false` and `enableUserData=false`. Streaming still sends only
the API key.

| Need | Query | Notes |
|------|-------|-------|
| `check()` | `GET /System/Info`, then `GET /Users/{user_id}` | 401 for a bad or missing key; 400 for an unknown user id |
| roots | `GET /UserViews?userId=` | keep `CollectionType` `music`, `playlists`, `boxsets`; drop the rest, including mixed libraries |
| library, folder | `GET /Items?parentId=&userId=&startIndex=&limit=` | non-recursive; `TotalRecordCount` is right |
| artist | `parentId=<artist>` first; if its total is 0, `albumArtistIds=<artist>&includeItemTypes=MusicAlbum&recursive=true` | see "Artists" |
| album | `parentId=<album>` | tracks come back in disc and track order |
| playlist | `GET /Playlists/{id}/Items?userId=&startIndex=&limit=` | playlist order |
| box set | `parentId=<box set>&userId=` | direct members (albums, tracks) |
| search | two unpaged queries, see "Search" | |
| lookup | `GET /Items?ids=a,b,…&userId=` | missing ids are left out |

- **Type mapping.** Root views → `library`; `Folder` → `folder`;
  `MusicArtist` → `artist` (browse only); `MusicAlbum` → `album`; `Playlist`
  → `playlist`; `BoxSet` → `collection`; `Audio` → `track`. Albums, playlists
  and box sets are `kind: collection` and browsable. Tracks are `kind: item`.
  The adapter drops every other type from a page itself.
- **Don't filter children with `includeItemTypes`.** On a non-recursive
  `parentId` query it makes Jellyfin search the whole subtree: the music
  library returned 42 items instead of its 4 children.
- **Artists.** An artist that has its own folder (`MusicArtist` with
  `IsFolder: true`) has the same id as the artist entry, and `parentId` on it
  returns the folder's contents. An artist that exists only in tags returns
  nothing for `parentId`, so its albums come from `albumArtistIds`. The total
  doesn't depend on the page, so every page takes the same branch.
- **Subtitles.** Album: `AlbumArtist`. Track: `Artists` joined, then `Album`.
  A track's `Album` is its file tag and can differ from the Jellyfin album it
  sits in, since Jellyfin builds albums from folders.
- **Movie box sets.** Box sets aren't music-only: almost all of the 161 on
  the test server were movie collections, and no field or filter tells them
  apart.
  Box sets in search results and in a `boxsets` library are probed with
  `parentId=<box set>&recursive=true&includeItemTypes=Audio&limit=0`, in
  parallel, and dropped when `TotalRecordCount` is 0. The answer is cached
  by box set id with its `Etag` (requested with `fields=Etag`), in the
  persistent item cache described in [Seeding](#seeding). A cached answer is
  used while the Etag matches. Adding a
  track to a box set and removing it again changed the Etag both times.
  Probing drops nodes, so `children()` keeps fetching upstream pages until it
  has `limit` nodes or reaches the end, with no cap. Every request asks for
  `limit` items. Once the page is full, `next_offset` points just past the
  last item used, so the rest of that upstream page is read again next time;
  its box set answers are cached by then.
- **Search.** With `searchTerm`, Jellyfin builds results from about
  3 × `limit` candidates: `TotalRecordCount` was 18 at `limit=6`, 30 at 10,
  and the true 55 at 200. `startIndex` pages don't match slices of the full
  list, and pages past 3 × `limit` are empty. Leaving out `limit` caps at 100.
  `/Search/Hints` is no better. So search isn't paged:
  - `searchTerm=&recursive=true&includeItemTypes=Audio,MusicAlbum,Playlist,MusicArtist&limit=500`
  - `searchTerm=&recursive=true&includeItemTypes=BoxSet&fields=Etag&limit=100`,
    then probed as above.
  - Results are the music list followed by the kept box sets.
    `next_offset` is null; `truncated` is true when either query returned
    its full limit. A request with `offset > 0` returns an empty page.
- **Lookup.** If an id isn't a GUID, Jellyfin ignores the `ids` filter and
  returns the root folders. `lookup()` sends only 32-character hex ids and
  treats the rest as missing. It checks each returned `Id` against the ids
  asked for, and sends at most 100 ids per request.
- **`members()`.** Playlists expand through `/Playlists/{id}/Items?userId=`,
  paged until done, so they play in playlist order. Albums and box sets use
  one `parentId=&recursive=true&includeItemTypes=Audio` query without
  `userId`. On 12.4 that query already descends through a box set's albums.
  The current two-level walk adds each album's tracks again, which plays them
  twice, so the result is de-duplicated, keeping the first position.
- **`user_id` and visibility.** Tested with an administrator and a user
  without admin rights (`IsAdministrator: false`, 10 enabled folders, Music
  among them). `userId` decides which views `/UserViews` returns, and so which
  roots the picker offers. It doesn't limit what the API key can reach by id:
  as the non-admin user, a `parentId` into an admin-only library returned all
  36 items, and `ids=` lookups of those items found every one. Music,
  playlist, box set and search results were the same for both users, since
  both can see Music. The second earlier test user (`ca1d…`) turned out to
  have `IsAdministrator: true`.
- **No visible music is the same as no music.** Making sure the chosen user
  can see the music is up to whoever enters `user_id`. When the user sees no
  usable items, whether because none exist or because the user can't see
  them, the adapter returns empty roots and pages, as for an empty server. It
  isn't an error.

### Seeding

The goal is that the picker never shows an empty page while the server has
music the BoopBox user can see. Probing box sets one by one is what makes that
slow, so a background job fills the cache ahead of time.

- **Item cache.** `source_items` (data_design.md "Source item cache") holds
  every item's Jellyfin type and each box set's `(Etag, has_audio)`. It
  survives restarts. A source's rows are cleared when it's deleted or its URL
  changes, and kept when `user_id` or the credential changes, since neither
  answer depends on the user. Types never expire: Jellyfin derives an id from
  the type and the path. Box set answers are checked against the Etag
  whenever a page includes the box set.
- **What a seed does.** For each root view of the user, one recursive, paged
  query (500 at a time) over
  `Folder,MusicArtist,MusicAlbum,Playlist,BoxSet,Audio` with `fields=Etag`,
  after a `limit=0` request per view for the totals. Every item's type is
  stored. Each box set whose Etag isn't cached is probed for audio. A seed
  runs at most 2 requests at once.
- **When it runs.** After a source is created; after its URL, settings or
  credential change; when it's enabled and its seed isn't `done`; on startup,
  for every enabled live source whose seed is `running` or that has none; and
  when someone presses Re-index. Disabling cancels the task and leaves the
  seed `running`, so enabling resumes it. Deleting cancels it and removes the
  seed row. There's no periodic refresh.
- **Job tracking.** `source_seeds` holds one row per source: state (`running`,
  `done`, `failed`), start and finish times, `items_done` and `items_total`,
  `retry_at` while it waits on a throttled server, the start of the current
  throttling streak, and the error code when it failed. A restart resumes
  every `running` seed, waiting out a future `retry_at` first.
- **Throttling.** Seed requests that get 429, 502, 503, 504 or a connection
  error retry with backoff: 1 s, doubling, each wait at most 1 h. Without
  `Retry-After`, a streak that's still failing 24 h after it started fails
  the seed. With `Retry-After`, the seed waits at least that long and keeps
  retrying indefinitely. The streak's start and the next retry time are
  stored, so a restart neither hits the server early nor resets the 24 h.
  Other statuses (400, 401, 403, 404) fail at once.
- **Interactive requests** (picker, `members()` and `duration()` at boop
  time, `open()`, `check()`) never wait long. A 429 or 503 with `Retry-After`
  of 5 seconds or less waits once and retries once; anything else is
  `source_unavailable`.
- **Picker during a seed.** Browsing works as before. Pages whose box sets
  aren't cached yet are slower, and their probes go into the same cache.

## Endpoints

Permission names are from `app/permissions.py`. The owner holds every
permission. Lists are paged with the existing `Page` shape and sorted as in
[List sorting](#list-sorting).

### Source types

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/api/source-types` | `sources.manage` | selectable types with their setting fields and `secret_required`; a plain list, not paged |

Labels and help text for types and fields live in the UI's translation files,
keyed by type and field, so the server sends no display text.

### Sources

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/api/sources` | `sources.manage` or `mappings.edit` | live sources |
| GET | `/api/sources/{id}` | `sources.manage` or `mappings.edit` | detail |
| POST | `/api/sources` | `sources.manage` | `{type, name, base_url, settings, secret?}`; 201 |
| PATCH | `/api/sources/{id}` | `sources.manage` | `name`, `base_url`, `settings`, `enabled`; a changed `base_url` needs `secret` too |
| PUT | `/api/sources/{id}/secret` | `sources.manage` | `{secret}` (1-1024) replaces the credential; 204 |
| POST | `/api/sources/{id}/check` | `sources.manage` | contacts the source; `{ok, code}` |
| POST | `/api/sources/{id}/seed` | `sources.manage` | re-index; 202; a disabled source is `conflict` |
| DELETE | `/api/sources/{id}` | `sources.manage` | soft delete, clearing the credential; 204 |

- `SourceOut`: `id`, `type`, `name`, `base_url`, `settings`, `enabled`,
  `secret_set`, `entry_count` (live entries on live mappings that use it),
  `seed` (`{state, started_at, finished_at, items_done, items_total,
  retry_at, error}` or null; see [Seeding](#seeding)),
  `created_at`, `updated_at`. The credential is never returned.
- A taken name (by `name_key`) is `conflict` on `name`. A taken
  `(type, base_url)` is `conflict` on `base_url`.
- `base_url` is normalized per data_design.md (lowercase scheme and host, no
  default port, no trailing slash) and must be `http` or `https` with a host
  and no credentials, query or fragment.
- **A URL change needs a new credential.** A `PATCH` whose normalized
  `base_url` differs from the stored one must carry `secret`, or it is
  `invalid_request` on `secret`. Otherwise a manager could point a source at
  their own server and have BoopBox send it the stored credential. The new
  secret is encrypted and saved in the same transaction.
- `settings` in a `PATCH` replaces the whole object.
- The credential is encrypted with `source_aad(id)`, as the CLI's
  `set-source-secret` does. Creating a source inserts the row first, then
  encrypts with the new id, in one transaction.
- `check` builds the source from the row directly, so it also works on a
  disabled source. It returns `{ok: true, code: null}` or
  `{ok: false, code: "source_unavailable"}`. It never returns upstream detail.
- Deleting leaves its entries dangling, as data_design.md describes, and
  clears the stored credential. The UI shows `entry_count` in the confirm
  dialog.

### Browsing a source

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/api/sources/{id}/items` | `mappings.edit` | `parent` or `search`, plus `limit`/`offset` |

- No `parent` and no `search`: the source's roots (one page, no paging).
- `parent=<id>`: that node's children. `search=<text>`: matches across the
  source. Both together is `invalid_request`.
- `search` is 1-100 characters after cleaning.
- Response: `BrowsePage {items: BrowseNode[], next_offset, truncated}`. The UI
  asks for the next page with `offset=next_offset`, and shows "Load more"
  only while it isn't null. A page can hold fewer than `limit` items without
  being the last.
- When `truncated` is true, the picker says there are more matches than it
  can show and asks for more words.
- A source id that doesn't exist or is deleted is `not_found` (404), as on the
  other source routes. A disabled source is `source_unavailable`, and so is
  an unreachable one, with the same status the stream route uses (502). A
  `parent` the source can't find is `item_unavailable` (404).
- `parent` is 1-256 characters on one line and goes to the adapter as an
  opaque string. Roots ignore `limit` and `offset`.

### Mappings

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/api/mappings` | `mappings.edit` | list; filters `search`, `needs_attention` |
| GET | `/api/mappings/{id}` | `mappings.edit` | detail with box ids and entries |
| POST | `/api/mappings` | `mappings.edit` | `{name, slug?}` → detail |
| PUT | `/api/mappings/{id}` | `mappings.edit` | replace the whole mapping (see [Saving a mapping](#saving-a-mapping)) |
| DELETE | `/api/mappings/{id}` | `mappings.edit` | hard delete |
| POST | `/api/mappings/{id}/check` | `mappings.edit` | re-check every live entry against its source |
| POST | `/api/mappings/{id}/write-tag` | `mappings.edit` + `device.control` on the box | `{device_id}`; sends `write_tag` with the slug |

- **List item** `MappingOut`: `id`, `slug`, `name`, `all_devices`,
  `device_count` (live boxes on its list; soft-deleted boxes don't count),
  `play_order`, `play_type`, `entry_count`, `missing_count`
  (live entries with `status = 'missing'`), `unusable_count` (live entries
  whose source is deleted or disabled), `updated_at`. One entry can count as
  both missing and unusable.
- **`needs_attention=true`** keeps mappings with no live entries, or with
  `missing_count` or `unusable_count` above 0.
- **`search`** matches the name (case-insensitive) or the slug, as a substring.
  `%` and `_` are literal. Case folding covers ASCII letters only.
- **Detail** `MappingDetail`: the list fields plus `device_ids` (live boxes,
  by id), `entries`
  and `created_at`. Each entry: `id`, `source_id`, `source_name` (null if the
  source is deleted), `source_usable`, `item`, `kind`, `title`, `status`,
  `status_checked_at`. Entries come in `position` order.
- **Create** follows "Choosing the slug" in data_design.md: a given slug is
  normalized and validated, and a taken one is `conflict` on `slug`. With no
  slug, the server derives one from the name and appends a suffix if it's
  taken. A new mapping has no entries and applies to every box.
- **Check** calls `lookup()` once per source used by the mapping and sets each
  entry's `status` and `status_checked_at`. It refreshes `title` from the
  source when the item is found. A source that can't be reached leaves its
  entries alone, per "Source outages don't mark entries". It returns the
  detail.
- **Write to tag** publishes `{"v": 1, "cmd": "write_tag", "slug": ...}` on
  `boopbox/<device_id>/cmd`. The box sends no reply in protocol v1, so the
  response is 202 and means only that the command was sent. The device must be
  live and not revoked. If the server isn't connected to the broker, the
  response is a new `mqtt_unavailable` code (503).

### Tags

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/api/tags` | `mappings.edit` | list; filter `mapped` (`true`/`false`) |
| GET | `/api/tags/{id}` | `mappings.edit` | detail |

- `TagOut`: `id`, `uid`, `first_seen_at`, `first_seen_device_id`,
  `first_slug`, `last_seen_at`, `last_seen_device_id`, `last_slug`,
  `rewritten` (`first_slug <> last_slug`), `slug_valid` (the normalized
  `last_slug` passes slug validation), `mapping` (`{id, name}` or null).
- The mapping match is `normalize_slug(last_slug) = mappings.slug`, done in SQL
  as `lower(trim(last_slug, ' \t\n\r\f\v'))`, the ASCII whitespace Python's
  `strip()` removes. Valid slugs are ASCII, so `lower()` is enough.
- `mapped=false` includes tags whose slug isn't a BoopBox slug; the UI labels
  them "Not a BoopBox tag".
- Device ids are returned without names. The UI shows names for boxes the user
  can see, from its device list.

## Saving a mapping

The mapping drawer edits a draft of the whole mapping. Nothing is sent until
Save. `PUT /api/mappings/{id}` takes the final state:

```json
{
  "expected_updated_at": "2026-12-01T21:20:00.000Z",
  "name": "Zelda",
  "play_order": "sequential",
  "play_type": "all",
  "all_devices": false,
  "device_ids": ["boop-kitchen"],
  "entries": [
    { "id": 12, "item": "a1b2", "kind": "collection", "title": "Ocarina OST" },
    { "source_id": 1, "item": "c3d4", "kind": "item", "title": "Song of Storms" }
  ]
}
```

- **Concurrency.** `expected_updated_at` must equal the mapping's current
  `updated_at`, or the save is `conflict` and nothing changes. The UI then
  offers to reload. Any change to the mapping or its entries bumps the
  mapping's `updated_at`/`updated_by`.
- **Entries are diffed in one transaction:**
  - An entry with `id` must be a live entry of this mapping, or the save is
    `invalid_request` on `entries.<index>.id`. It keeps its source; a
    `source_id` that differs is rejected.
  - A changed `item` or `kind` is an edit: it sets `updated_*` and resets
    `status` to `unknown` and `status_checked_at` to null.
  - A changed position (from list order) or `title` sets `updated_*`.
  - An entry with no `id` is inserted with its `source_id`, which must be a
    live source.
  - A live entry missing from the list is soft-deleted.
  - Positions are rewritten as 0, 1, 2, ... in list order.
  - Duplicate `(source_id, item)` pairs are `invalid_request` on the later
    entry. At most 999 entries.
- **Boxes.** `device_ids` must be live devices (revoked is fine), and is
  ignored (but kept as sent) when `all_devices` is true. A repeated id is
  ignored. Rows are inserted and hard-deleted to match. Rows left over for
  deleted boxes are removed without counting as a change.
  The editor may not be able to see every listed box; it shows unknown ids as
  plain chips and sends them back unchanged.
- **Playback progress** is deleted for the whole mapping when the play list
  (entries added, removed or moved, or an item or kind changed), `play_order`
  or `play_type` change. A title, name or box change keeps it. When the new
  `all_devices` is false, progress is also deleted for every box not on the
  new list, since those boxes can no longer play the slug.
- **No-op.** A body equal to the current state changes nothing and doesn't
  bump `updated_at`.
- Returns the new detail.

## Screens

All three screens follow the devices pattern: a `ResponsiveList`, an Add modal,
and a `BottomPanel` drawer with the open item in router state. A
`/<screen>/:id` link redirects into the drawer.

### Navigation

Devices, Mappings, Tags, Sources, Users, Server settings, Account. Mappings
and Tags need `mappings.edit`. Sources needs `sources.manage`. Items the user
can't use are hidden, as today.

### Sources screen

`/sources`. List columns: name, type, URL, status (disabled badge, "no
credential" badge). Add opens a modal with the type, then the name, URL,
credential and the type's settings fields, rendered from `/api/source-types`.

Drawer sections:

- **Details:** type, URL, entry count, timestamps.
- **Edit:** name, URL and settings, with Save. Once the URL differs from the
  saved one, a required credential field appears, with help text saying why.
- **Credential:** "Replace credential" opens a password field. The current
  value is never shown.
- **Connection:** "Check connection" shows success or the translated error.
- **Enable/disable:** a switch that saves on toggle, with help text saying a
  disabled source isn't used for playback and its entries are skipped.
  Disabling confirms first and says how many entries will be skipped;
  enabling doesn't. The same Status section shows indexing: progress while a
  seed runs, the retry time while it waits on a throttled server, when it
  finished, or that it failed. A Re-index button starts it again. While a
  seed runs, the drawer refetches the source every 2 seconds.
- **Danger zone:** delete. The confirm names the source and says how many
  entries will stop playing.

### Mappings screen

`/mappings`. List columns: name with the slug under it, entries, boxes ("All
boxes", "N boxes", "No boxes"), playback, health badges ("Nothing to play",
"N missing", "N on unavailable sources") and last changed (sortable, newest
first). Above the list: a search box and a "Needs attention" switch, both
kept in the URL.

Add opens a modal with name and optional slug, with help text saying the slug
can't change later because tags carry it. On create, the drawer opens on the
new mapping and shows the final slug.

The drawer is one form with Save and Discard at the bottom, enabled when the
draft differs from the server copy. Closing the drawer or switching mappings
with unsaved changes asks to discard first.

- **Details:** name; slug read-only with a copy button; "Write to tag"
  (box select, limited to live boxes the user can control, then Send; a
  one-line hint says the next tag booped on that box is written). Hidden
  without such a box; one box is preselected. It works with unsaved changes,
  since the slug can't change. The success notice asks for a boop within 30
  seconds, the box's write window. `mqtt_unavailable`, like
  `source_unavailable`, is left to the screen by the query client.
- **Playback:** play order and play type as radios, each option with a
  one-line hint.
- **Boxes:** "Every box" or "Only these boxes" with a device multi-select. Its
  hint says that with no boxes the tag plays nowhere.
- **Entries:** the ordered list. Each row shows the title (or the item id if
  there's no title), source name, type icon, and a status badge. Row actions:
  move up, move down, remove, and "Replace" for a missing entry (opens the
  picker; the chosen node replaces the entry's item and kind on the same
  source). "Add" opens the picker. "Check entries" re-checks against the
  sources; it is disabled while the draft has unsaved changes.
  Entries added or replaced from the picker show "Found" in the draft, since
  the picker has just seen them; the status isn't sent. A save that leaves
  entries on usable sources unchecked runs the check before it finishes,
  without a notice. If that check fails, the save still stands and those
  entries show "Not checked".
- **Danger zone:** delete. The confirm says the slug stops working at once and
  is free for reuse.

A save that gets `conflict` shows a notice with "Reload", which drops the
draft and refetches.

### Item picker

A modal opened from the entries section.

- A source select (live, enabled sources), defaulting to the last one used.
- A search box. With text, results come from `search`; empty, the view shows
  browsing.
- Browsing starts at the roots and follows `browsable` nodes, with a
  breadcrumb to go back up.
- Each result shows its type icon, title and subtitle. Nodes with a `kind` have
  an Add button; browsable nodes open on click. Already-added nodes show
  "Added".
- The picker adds to the draft and stays open, so several entries can be added
  in one go. Pages load with "Load more", driven by `next_offset`. Search
  isn't paged on Jellyfin, so a search shows one list and, when `truncated`
  is true, a note asking for more words.
- A search covers the whole source, not the open folder, and hides the
  breadcrumb. Opening a result starts a new path from the roots.
- "Replace" shows only on missing entries whose source is usable, and keeps
  the picker on that source.
- The `collection` node type is labelled "Box set", so it doesn't read as
  the entry kind "Collection".
- A `source_unavailable` answer shows in the picker. The query client
  doesn't retry it or show its "Something went wrong" notice.

### Tags screen

`/tags`. List columns: UID, last slug, mapping (its name, "Not set up", or "Not
a BoopBox tag" when `slug_valid` is false), last seen (box and time). Above the
list: an All / Not set up filter, kept in the URL. Slugs are shown as inert
text, per "Untrusted text".

Drawer:

- **Sightings:** first and last seen, with box and slug for each. A note when
  the tag was rewritten.
- **Mapping:** "Open mapping" for a mapped tag; "Set up" for an unmapped tag
  with a valid slug, which opens the Add mapping modal with the slug filled in.

## Frontend structure

- **Features:** `features/sources`, `features/mappings`, `features/tags`, each
  with `api.ts`, a page, a panel and an `openX.tsx` like the devices feature.
- **Translation namespaces:** `sources`, `mappings`, `tags`.
- **Query keys:**
  - `['source types']`
  - `['sources']`, `['sources', 'list', params]`, `['sources', id]`,
    `['sources', id, 'items', {parent, search}]`
  - `['mappings']`, `['mappings', 'list', params]`, `['mappings', id]`
  - `['tags']`, `['tags', 'list', params]`, `['tags', id]`
- **Invalidation:** saving or deleting a mapping invalidates `['mappings']` and
  `['tags']` (a tag's mapping can change). Source writes invalidate
  `['sources']` and `['mappings']` (source names and usability show on
  mappings).
- **Device names** for box chips and tag sightings come from one
  `useAllDevices()` query (`limit=200`, sorted by name), the most the API
  allows per page. Ids it doesn't return show as plain ids.
- **Draft state** for the mapping editor lives in `@mantine/form`. The draft
  is reset from the server copy when a different mapping opens or after Save.

## Testing

**Server (pytest), per route:** denied without the permission, allowed with
it, allowed for the owner; validation errors carry `code` and `field`; and:

- sorting: each allowed field in both orders, `NULLS LAST`, stable ties,
  unknown field rejected
- sources: name and endpoint conflicts, URL normalization, credential never
  returned, encrypted with the source's AAD, `check` on a disabled source,
  `fake` not selectable, settings validated against the type
- browse: roots, children, search, paging, disabled source, fake adapter
  behind it
- Jellyfin adapter: type mapping and error mapping against recorded
  responses, as `test_jellyfin.py` does today
- mappings: slug proposal and conflicts, the `PUT` diff rules, the stale
  `expected_updated_at` conflict, no-op saves, progress invalidation, check
  marking `ok`/`missing` and leaving entries alone on an outage, write-tag
  needing `device.control` and publishing the right payload
- tags: the mapped filter, `slug_valid`, `rewritten`, the normalized match

**Frontend (Vitest + MSW):**

- sort headers and the phone sort select update the URL and reset the page
- source form renders from type metadata; credential never shown
- mapping editor: Save enabled only when dirty, reorder, remove, discard guard
  on close, conflict notice and reload, server `field` errors land on the
  right entry
- picker: search, browse, breadcrumb, add, already-added state
- tag Set up opens Add mapping with the slug filled in

## Implementation order

Each step ends with its tests passing. Task files are in
[ui_tasks/](ui_tasks/summary.md).

1. **Sorting.** Server helper, users and devices routes, UI hook and sortable
   `ResponsiveList`.
2. **Sources.** Source type metadata, repository, routes, screens.
3. **Browsing.** `Browser` protocol, Jellyfin adapter (after a spike against a
   real server), the persistent item cache, page filling and retries,
   background seeding and its status in the drawer, browse route.
4. **Mappings.** Repository, create, save, delete, check, write-tag routes;
   list, editor, entries, picker.
5. **Tags.** Repository, routes, screen and Set up.
6. **Docs.** README replaces the SQL instructions; deferred.md and
   data_design.md reconciled.

## Open questions

- **Jellyfin browse queries.** Settled by task 10; see
  [Jellyfin queries](#jellyfin-queries).
- **Playlists in `members()`.** Settled by task 10: `/Playlists/{id}/Items`
  with `userId`, for playlist order.
