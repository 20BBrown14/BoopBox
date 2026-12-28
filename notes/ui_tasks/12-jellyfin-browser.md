# 12 — Jellyfin browser

Step 3 (Browsing) · Depends on: 10, 11 · Size: M

## Goal

`JellyfinSource` implements `Browser` using the queries from task 10
(ui_design.md "Jellyfin queries").

## Changes

- `check`, `roots`, `children`, `search`, `lookup` in
  `app/sources/jellyfin.py`, each as in the queries table. Every browse query
  sends `userId`, `enableImages=false` and `enableUserData=false`.
- `check`: `/System/Info`, then `/Users/{user_id}`.
- `roots`: `/UserViews`, keeping `music`, `playlists` and `boxsets` views.
  No matching views is an empty list, not an error, whether the server has no
  music or the user can't see it.
- `children` picks its query from the parent's Jellyfin type. Types come from
  an in-memory id → type cache, filled only from items Jellyfin returned
  (pages, search, lookups, roots) and never expired, since Jellyfin's id
  hashes the type with the path. On a miss, one `ids=<parent>` lookup; an
  empty lookup is `item_unavailable`. When a children query gets a 400 or 404,
  the entry is dropped and looked up once more: empty means
  `item_unavailable`, otherwise the original error stands.
- Artist: `parentId`, falling back to `albumArtistIds` albums when
  the total is 0. Playlist: `/Playlists/{id}/Items`. No `includeItemTypes`
  on non-recursive queries; unmapped types are dropped after the response.
  `next_offset` is `offset + limit` while that's below `TotalRecordCount`.
- Box set audio probe with an in-memory cache on the instance, keyed by box set
  id and storing `(etag, has_audio)`. Box sets are requested with
  `fields=Etag`. Any `BoxSet` on any page is probed, only when it isn't cached
  or its Etag changed, at most 8 at a time. No size cap.
- `search`: the music query (limit 500) and the box set query (limit 100,
  then probed). Returns the music list followed by the kept box sets,
  `next_offset: null`, and `truncated` when either query hit its limit.
  `offset > 0` returns an empty page without calling Jellyfin.
- `lookup`: only 32-character hex ids are sent (either case), at most 100 per
  request. Returned ids are matched case-insensitively against the ones asked
  for.
- Map Jellyfin types onto `NodeType` and `kind` per ui_design.md; drop
  everything else.
- `subtitle`: album → `AlbumArtist` or null. Track → `Artists` joined with
  ", " (or `AlbumArtist` when there are none), then " · " and `Album`; missing
  parts are left out, null when nothing is left. Everything else → null.
- `members()`: the item's type comes from the same cache or lookup.
  Playlists go through `/Playlists/{id}/Items?userId=`; anything else through
  one recursive `includeItemTypes=Audio` query, de-duplicated in order. Both
  page with `limit=500` until `TotalRecordCount`. This fixes the duplicate
  tracks the current two-level walk produces.
- `check`: every failure is `source_unavailable`; the log detail says which
  step failed.
- Errors go through `_raise_for_status` / `_connection_error`. A 400 from
  `/Users/{id}` or `/UserViews` is `source_unavailable`.
- `user_id` is already required in `app/sources/__init__.py` (task 10).

## Tests

Against the task 10 fixtures through a mock transport, as `test_jellyfin.py`
does:

- each method and the type mapping;
- `next_offset` on a full page, a last page and a page shortened by dropped
  box sets;
- the artist fallback;
- the probe cache: a second search with the same Etags makes no probe
  requests, and a changed Etag probes again;
- search `truncated` at each cap;
- lookup with a missing id, a non-hex id and more than 100 ids;
- playlist order in `members()`, and box set de-duplication;
- 401 and connection errors.

## Review focus

No upstream detail in anything that reaches the client. Ids from the client
go into query parameters or escaped path segments only.
