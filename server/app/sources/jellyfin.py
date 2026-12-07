"""Jellyfin media source.

Opens an item's audio byte stream (honoring Range), reports duration from item
metadata, expands a collection to its member item ids, and browses the library
for the item picker. The queries are described in notes/ui_design.md,
"Jellyfin queries". Every upstream failure maps to a `SourceError` with a
generic code; the real detail (URLs, item ids, keys, upstream bodies) stays in
`log_detail` and never reaches the client.
"""

import asyncio
import logging
import re
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import TypeVar
from urllib.parse import quote

import httpx2 as httpx

from app.errors import ErrorCode
from app.sources.cache import CachedItem, ItemCache, MemoryItemCache
from app.sources.retry import (
    INTERACTIVE_MAX_WAIT,
    INTERACTIVE_STATUSES,
    Clock,
    Sleep,
    interactive,
    parse_retry_after,
    patient,
)
from app.types.source import (
    BrowseNode,
    BrowsePage,
    NodeKind,
    NodeType,
    Range,
    SeedRun,
    SourceError,
)

logger = logging.getLogger(__name__)

# Ticks are 100-nanosecond units; 10_000_000 per second.
_TICKS_PER_SECOND = 10_000_000
_DEFAULT_TIMEOUT = httpx.Timeout(10.0, connect=5.0)

# Jellyfin ignores an `ids` filter holding anything else and returns the root
# folders, so only ids of this form are ever sent.
_ITEM_ID = re.compile(r"[0-9a-fA-F]{32}")
_ROOT_COLLECTION_TYPES = {"music", "playlists", "boxsets"}
_NODE_TYPES: dict[str, tuple[NodeType, NodeKind | None]] = {
    "Folder": ("folder", None),
    "MusicArtist": ("artist", None),
    "MusicAlbum": ("album", "collection"),
    "Playlist": ("playlist", "collection"),
    "BoxSet": ("collection", "collection"),
    "Audio": ("track", "item"),
}
_MUSIC_SEARCH_TYPES = "Audio,MusicAlbum,Playlist,MusicArtist"
# Search builds results from about 3 x limit candidates and can't be paged, so
# each query asks for one large page.
_MUSIC_SEARCH_LIMIT = 500
_BOXSET_SEARCH_LIMIT = 100
_LOOKUP_BATCH = 100
_MEMBERS_PAGE = 500
_PROBES_AT_ONCE = 8
# A seed lists one page at a time and waits for that page's probes, so this
# also caps the whole seed.
_SEED_PROBES_AT_ONCE = 2
_SEED_TYPES = "Folder,MusicArtist,MusicAlbum,Playlist,BoxSet,Audio"
_SEED_PAGE = 500

T = TypeVar("T")


class JellyfinStream:
    """An open ranged read over a Jellyfin audio response.

    Async context manager: `__aexit__` closes the underlying httpx stream so the
    upstream connection is released when the box disconnects mid-stream.
    """

    def __init__(self, response: httpx.Response, ctx: object) -> None:
        self._response = response
        self._ctx = ctx
        self.closed = False

        self.content_type = response.headers.get(
            "content-type", "application/octet-stream"
        )
        content_range = response.headers.get("content-range")
        if response.status_code == 206 and content_range:
            start, end, total = _parse_content_range(content_range)
            self.content_range: tuple[int, int, int] | None = (start, end, total)
            self.total_size = total
            self.content_length = end - start + 1
        else:
            self.content_range = None
            length = response.headers.get("content-length")
            self.total_size = int(length) if length is not None else 0
            self.content_length = self.total_size

    async def aiter_bytes(self) -> AsyncIterator[bytes]:
        async for chunk in self._response.aiter_bytes():
            yield chunk

    async def __aenter__(self) -> "JellyfinStream":
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self._ctx.__aexit__(*exc)
        self.closed = True


def _parse_content_range(header: str) -> tuple[int, int, int]:
    # "bytes 0-1023/2048"
    _, _, spec = header.partition(" ")
    rng, _, total = spec.partition("/")
    start_s, _, end_s = rng.partition("-")
    return int(start_s), int(end_s), int(total)


class _UpstreamStatus(SourceError):
    """A `SourceError` from an HTTP status, keeping the status for retries."""

    def __init__(self, code: ErrorCode, log_detail: str, status: int) -> None:
        super().__init__(code, log_detail=log_detail)
        self.status = status


class JellyfinSource:
    """A `MediaSource` backed by a Jellyfin server, addressed by opaque item ids."""

    def __init__(
        self,
        base_url: str,
        api_key: str,
        user_id: str | None = None,
        *,
        client: httpx.AsyncClient | None = None,
        cache: ItemCache | None = None,
        sleep: Sleep = asyncio.sleep,
        now: Clock = time.time,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._api_key = api_key
        self._user_id = user_id or None
        self._client = client or httpx.AsyncClient(
            base_url=self._base_url,
            headers=self._auth_headers(),
            timeout=_DEFAULT_TIMEOUT,
            follow_redirects=True,
        )
        # Item types and box set answers. Types never expire: Jellyfin derives
        # an id from the item's type and path, so an id can't change type.
        self._cache = cache or MemoryItemCache()
        self._probes = asyncio.Semaphore(_PROBES_AT_ONCE)
        self._seed_probes = asyncio.Semaphore(_SEED_PROBES_AT_ONCE)
        self._sleep = sleep
        self._now = now

    def _auth_headers(self) -> dict[str, str]:
        return {"Authorization": f'MediaBrowser Token="{self._api_key}"'}

    def _require_key(self) -> None:
        if not self._api_key:
            raise SourceError(
                ErrorCode.source_unavailable,
                log_detail="jellyfin api key not configured",
            )

    def _require_user(self) -> str:
        self._require_key()
        if not self._user_id:
            raise SourceError(
                ErrorCode.source_unavailable,
                log_detail="jellyfin user_id not configured",
            )
        return self._user_id

    async def aclose(self) -> None:
        await self._client.aclose()

    async def duration(self, item: str) -> int | None:
        self._require_key()
        items = await self._list_items(item, ids=item)
        if not items:
            raise SourceError(
                ErrorCode.item_unavailable,
                log_detail=f"jellyfin has no item {item!r}",
            )
        ticks = items[0].get("RunTimeTicks")
        if not ticks:
            return None
        return int(ticks) // _TICKS_PER_SECOND

    async def open(self, item: str, byte_range: Range | None) -> JellyfinStream:
        self._require_key()
        headers = {}
        if byte_range is not None:
            headers["Range"] = f"bytes={byte_range.start}-{byte_range.end}"
        for attempt in (1, 2):
            ctx = self._client.stream(
                "GET",
                f"/Audio/{item}/stream",
                params={"static": "true"},
                headers=headers,
            )
            try:
                response = await ctx.__aenter__()
            except httpx.HTTPError as err:
                raise _connection_error(err) from err
            if response.status_code < 400:
                return JellyfinStream(response, ctx)
            # Read + close before mapping so the connection is released.
            await response.aread()
            await ctx.__aexit__(None, None, None)
            wait = None
            if attempt == 1 and response.status_code in INTERACTIVE_STATUSES:
                wait = parse_retry_after(
                    response.headers.get("retry-after"), self._now()
                )
            if wait is None or wait > INTERACTIVE_MAX_WAIT:
                break
            await self._sleep(wait)
        _raise_for_status(response, item)
        raise AssertionError("unreachable")

    async def members(self, collection: str) -> list[str]:
        """Expand a collection to its playable `Audio` item ids, in order.

        Playlists go through `/Playlists/{id}/Items`, the only query that keeps
        playlist order. Anything else is one recursive Audio query, which on
        Jellyfin 12.4 descends through a box set's albums; duplicates are
        dropped, keeping the first position.
        """
        user = self._require_user()

        async def expand(item_type: str) -> list[dict]:
            if item_type == "Playlist":
                return await self._all(
                    f"/Playlists/{collection}/Items",
                    {"userId": user},
                    collection,
                )
            return await self._all(
                "/Items",
                {
                    "parentId": collection,
                    "recursive": "true",
                    "includeItemTypes": "Audio",
                },
                collection,
            )

        raws = await self._typed(collection, expand)
        member_ids = list(
            dict.fromkeys(
                raw["Id"]
                for raw in raws
                if raw.get("Type") == "Audio" and isinstance(raw.get("Id"), str)
            )
        )
        if not member_ids:
            raise SourceError(
                ErrorCode.item_unavailable,
                log_detail=f"jellyfin collection {collection!r} has no audio members",
            )
        return member_ids

    async def check(self) -> None:
        """Every failure is `source_unavailable`; the detail names the step."""
        user = self._require_user()
        try:
            await self._get("/System/Info", {}, "system info")
            await self._get(f"/Users/{quote(user, safe='')}", {}, "user_id")
        except SourceError as err:
            if err.code is ErrorCode.source_unavailable:
                raise
            raise SourceError(
                ErrorCode.source_unavailable,
                log_detail=f"jellyfin check: {err.log_detail}",
            ) from err

    async def roots(self) -> list[BrowseNode]:
        """The user's music, playlist and box set views. None is an empty list."""
        user = self._require_user()
        body = await self._get("/UserViews", {"userId": user}, "user views")
        views = [
            raw
            for raw in _items(body)
            if raw.get("CollectionType") in _ROOT_COLLECTION_TYPES
            and isinstance(raw.get("Id"), str)
        ]
        await self._cache.put(_types_of(views))
        return [
            BrowseNode(
                id=raw["Id"],
                title=_text(raw.get("Name")) or raw["Id"],
                type="library",
                kind=None,
                browsable=True,
            )
            for raw in views
        ]

    async def children(self, parent: str, limit: int, offset: int) -> BrowsePage:
        """Fetches upstream pages until it has `limit` nodes or reaches the
        end, since dropped box sets can leave an upstream page empty. Once
        the page is full, `next_offset` points just past the last item used."""
        self._require_user()

        async def fetch(item_type: str, start: int, count: int) -> dict:
            paging = {"startIndex": str(start), "limit": str(count)}
            if item_type == "Playlist":
                return await self._get(
                    f"/Playlists/{parent}/Items", self._browse(**paging), parent
                )
            body = await self._get(
                "/Items", self._browse(parentId=parent, **paging), parent
            )
            if item_type == "MusicArtist" and _total(body) == 0:
                # An artist without its own folder: list its albums instead.
                body = await self._get(
                    "/Items",
                    self._browse(
                        albumArtistIds=parent,
                        includeItemTypes="MusicAlbum",
                        recursive="true",
                        **paging,
                    ),
                    parent,
                )
            return body

        async def fill(item_type: str) -> BrowsePage:
            nodes: list[BrowseNode] = []
            cursor = offset
            while True:
                body = await fetch(item_type, cursor, limit)
                total = _total(body)
                for index, node in await self._indexed_nodes(_items(body)):
                    nodes.append(node)
                    if len(nodes) >= limit:
                        after = cursor + index + 1
                        return BrowsePage(
                            items=tuple(nodes),
                            next_offset=after if after < total else None,
                        )
                cursor += limit
                if cursor >= total:
                    return BrowsePage(items=tuple(nodes))

        return await self._typed(parent, fill)

    async def search(self, query: str, limit: int, offset: int) -> BrowsePage:
        """One unpaged list: music matches, then box sets with audio. `limit`
        isn't used, and any `offset` past 0 is an empty page."""
        self._require_user()
        if offset > 0:
            return BrowsePage(items=())
        music, boxsets = await asyncio.gather(
            self._get(
                "/Items",
                self._browse(
                    searchTerm=query,
                    recursive="true",
                    includeItemTypes=_MUSIC_SEARCH_TYPES,
                    limit=str(_MUSIC_SEARCH_LIMIT),
                ),
                "search",
            ),
            self._get(
                "/Items",
                self._browse(
                    searchTerm=query,
                    recursive="true",
                    includeItemTypes="BoxSet",
                    limit=str(_BOXSET_SEARCH_LIMIT),
                ),
                "box set search",
            ),
        )
        music_items, boxset_items = _items(music), _items(boxsets)
        nodes = await self._nodes(music_items) + await self._nodes(boxset_items)
        return BrowsePage(
            items=tuple(nodes),
            truncated=len(music_items) >= _MUSIC_SEARCH_LIMIT
            or len(boxset_items) >= _BOXSET_SEARCH_LIMIT,
        )

    async def lookup(self, items: list[str]) -> dict[str, BrowseNode]:
        self._require_user()
        wanted: dict[str, list[str]] = {}
        for item in items:
            if _ITEM_ID.fullmatch(item):
                wanted.setdefault(item.lower(), []).append(item)
        keys = list(wanted)
        found: dict[str, BrowseNode] = {}
        for start in range(0, len(keys), _LOOKUP_BATCH):
            batch = ",".join(keys[start : start + _LOOKUP_BATCH])
            body = await self._get("/Items", self._browse(ids=batch), "lookup")
            for node in await self._nodes(_items(body)):
                for asked in wanted.get(node.id.lower(), ()):
                    found[asked] = node
        return found

    def _browse(self, **params: str) -> dict[str, str]:
        return {
            "userId": self._user_id or "",
            "enableImages": "false",
            "enableUserData": "false",
            "fields": "Etag",
            **params,
        }

    async def _type_of(self, item: str) -> tuple[str, bool]:
        """The item's Jellyfin type and whether it came from the cache. An
        unknown item is `item_unavailable`."""
        if not _ITEM_ID.fullmatch(item):
            raise SourceError(
                ErrorCode.item_unavailable,
                log_detail=f"jellyfin id {item!r} is not a Jellyfin id",
            )
        key = item.lower()
        cached = (await self._cache.get([item])).get(key)
        if cached is not None:
            return cached.type, True
        body = await self._get("/Items", self._browse(ids=item), item)
        found = _types_of(_items(body))
        await self._cache.put(found)
        for item_id, entry in found.items():
            if item_id.lower() == key:
                return entry.type, False
        raise SourceError(
            ErrorCode.item_unavailable,
            log_detail=f"jellyfin has no item {item!r}",
        )

    async def _typed(self, item: str, run: Callable[[str], Awaitable[T]]) -> T:
        """`run(type)` for the item. Jellyfin answers 400 or 404 for an item
        that's gone, so a cached type is checked again before that error
        stands, and a deleted item comes out as `item_unavailable`."""
        item_type, cached = await self._type_of(item)
        try:
            return await run(item_type)
        except _UpstreamStatus as err:
            if not cached or err.status not in (400, 404):
                raise
            await self._cache.drop(item)
            await self._type_of(item)
            raise

    async def _nodes(self, raws: list[dict]) -> list[BrowseNode]:
        return [node for _, node in await self._indexed_nodes(raws)]

    async def _indexed_nodes(
        self, raws: list[dict], run: SeedRun | None = None
    ) -> list[tuple[int, BrowseNode]]:
        """Map raw items to nodes with their index in `raws`, dropping
        unusable types and box sets without audio. Records every item's type,
        in one cache write."""
        usable = [raw for raw in raws if isinstance(raw.get("Id"), str)]
        updates = _types_of(usable)
        with_audio, answers = await self._boxsets_with_audio(
            [raw for raw in usable if raw.get("Type") == "BoxSet"], run
        )
        updates.update(answers)
        await self._cache.put(updates)
        nodes = []
        for index, raw in enumerate(raws):
            if not isinstance(raw.get("Id"), str):
                continue
            if raw.get("Type") == "BoxSet" and raw["Id"] not in with_audio:
                continue
            node = _to_node(raw)
            if node is not None:
                nodes.append((index, node))
        return nodes

    async def _boxsets_with_audio(
        self, raws: list[dict], run: SeedRun | None = None
    ) -> tuple[set[str], dict[str, CachedItem]]:
        """Ids of the box sets that hold audio, and the new answers to cache.
        Most box sets are movie collections, and nothing in the item says
        which, so each one is probed unless the cached answer's Etag still
        matches."""
        if not raws:
            return set(), {}
        cached = await self._cache.get([raw["Id"] for raw in raws])
        keep: set[str] = set()
        to_probe: list[tuple[str, str | None]] = []
        for raw in raws:
            item_id = raw["Id"]
            etag = raw.get("Etag") if isinstance(raw.get("Etag"), str) else None
            known = cached.get(item_id.lower())
            if (
                etag is not None
                and known is not None
                and known.etag == etag
                and known.has_audio is not None
            ):
                if known.has_audio:
                    keep.add(item_id)
            else:
                to_probe.append((item_id, etag))
        probed = await asyncio.gather(
            *(self._has_audio(item_id, run) for item_id, _ in to_probe)
        )
        answers: dict[str, CachedItem] = {}
        for (item_id, etag), has_audio in zip(to_probe, probed, strict=True):
            if has_audio is None:
                continue
            if etag is not None:
                answers[item_id] = CachedItem("BoxSet", etag, has_audio)
            if has_audio:
                keep.add(item_id)
        return keep, answers

    async def _has_audio(self, boxset: str, run: SeedRun | None) -> bool | None:
        """None when the box set is gone by the time it's probed."""
        async with self._seed_probes if run is not None else self._probes:
            try:
                body = await self._get(
                    "/Items",
                    {
                        "parentId": boxset,
                        "recursive": "true",
                        "includeItemTypes": "Audio",
                        "limit": "0",
                    },
                    boxset,
                    run,
                )
            except _UpstreamStatus as err:
                if err.status in (400, 404):
                    return None
                raise
        return _total(body) > 0

    async def seed(self, run: SeedRun) -> None:
        """Every item's type and every box set's audio answer, view by view.
        At most `_SEED_PROBES_AT_ONCE` requests run at once."""
        user = self._require_user()
        body = await self._get("/UserViews", {"userId": user}, "user views", run)
        views = [
            raw["Id"]
            for raw in _items(body)
            if raw.get("CollectionType") in _ROOT_COLLECTION_TYPES
            and isinstance(raw.get("Id"), str)
        ]
        await self._cache.put(_types_of(_items(body)))

        def listing(view: str, **paging: str) -> dict[str, str]:
            return self._browse(
                parentId=view,
                recursive="true",
                includeItemTypes=_SEED_TYPES,
                **paging,
            )

        totals = [
            _total(await self._get("/Items", listing(view, limit="0"), view, run))
            for view in views
        ]
        total = sum(totals)
        done = 0
        await run.progress(done, total)
        for view, view_total in zip(views, totals, strict=True):
            start = 0
            while start < view_total:
                page = _items(
                    await self._get(
                        "/Items",
                        listing(view, startIndex=str(start), limit=str(_SEED_PAGE)),
                        view,
                        run,
                    )
                )
                if not page:
                    break
                await self._indexed_nodes(page, run)
                start += len(page)
                done = min(done + len(page), total)
                await run.progress(done, total)
        await run.progress(total, total)

    async def _all(self, path: str, params: dict[str, str], what: str) -> list[dict]:
        """Every item from a paged query, `_MEMBERS_PAGE` at a time."""
        out: list[dict] = []
        while True:
            body = await self._get(
                path,
                {
                    **params,
                    "enableImages": "false",
                    "enableUserData": "false",
                    "startIndex": str(len(out)),
                    "limit": str(_MEMBERS_PAGE),
                },
                what,
            )
            page = _items(body)
            out.extend(page)
            if not page or len(out) >= _total(body):
                return out

    async def _send(self, path: str, params: dict[str, str]) -> httpx.Response:
        try:
            return await self._client.get(path, params=params)
        except httpx.HTTPError as err:
            raise _connection_error(err) from err

    async def _get(
        self,
        path: str,
        params: dict[str, str],
        what: str,
        run: SeedRun | None = None,
    ) -> dict:
        """A JSON object from Jellyfin, retried per `retry.py`: patiently for
        a seed `run`, briefly otherwise. Upstream failures map to the error
        vocabulary with log-only detail."""

        def send() -> Awaitable[httpx.Response]:
            return self._send(path, params)

        if run is None:
            resp = await interactive(send, sleep=self._sleep, now=self._now)
        else:
            resp = await patient(send, run, sleep=self._sleep, now=self._now)
        _raise_for_status(resp, what)
        try:
            body = resp.json()
        except ValueError as err:
            raise SourceError(
                ErrorCode.source_unavailable,
                log_detail=f"jellyfin {path} not JSON for {what!r}",
            ) from err
        if not isinstance(body, dict):
            raise SourceError(
                ErrorCode.source_unavailable,
                log_detail=f"jellyfin {path} not an object for {what!r}",
            )
        return body

    async def _list_items(self, item: str, **params: str) -> list[dict]:
        """GET /Items with `params`, returning the raw `Items` list. No `userId`
        is sent: the API key scopes the request."""
        return _items(await self._get("/Items", params, item))


def _items(body: dict) -> list[dict]:
    items = body.get("Items")
    if not isinstance(items, list):
        return []
    return [item for item in items if isinstance(item, dict)]


def _total(body: dict) -> int:
    total = body.get("TotalRecordCount")
    return total if isinstance(total, int) else 0


def _text(value: object) -> str | None:
    return value if isinstance(value, str) and value else None


def _types_of(raws: list[dict]) -> dict[str, CachedItem]:
    return {
        raw["Id"]: CachedItem(raw["Type"])
        for raw in raws
        if isinstance(raw.get("Id"), str) and isinstance(raw.get("Type"), str)
    }


def _to_node(raw: dict) -> BrowseNode | None:
    mapped = _NODE_TYPES.get(raw.get("Type"))
    if mapped is None:
        return None
    node_type, kind = mapped
    item_id = raw["Id"]
    return BrowseNode(
        id=item_id,
        title=_text(raw.get("Name")) or item_id,
        type=node_type,
        kind=kind,
        browsable=node_type != "track",
        subtitle=_subtitle(raw, node_type),
    )


def _subtitle(raw: dict, node_type: NodeType) -> str | None:
    if node_type == "album":
        return _text(raw.get("AlbumArtist"))
    if node_type != "track":
        return None
    artists = raw.get("Artists")
    names = [a for a in artists if _text(a)] if isinstance(artists, list) else []
    by = ", ".join(names) or _text(raw.get("AlbumArtist"))
    parts = [part for part in (by, _text(raw.get("Album"))) if part]
    return " · ".join(parts) or None


def _build_jellyfin(
    row, secret: str | None, options: dict, cache: ItemCache
) -> JellyfinSource:
    user_id = options.get("user_id")
    return JellyfinSource(
        base_url=row.base_url,
        api_key=secret or "",
        user_id=user_id if isinstance(user_id, str) else None,
        cache=cache,
    )


def _connection_error(err: httpx.HTTPError) -> SourceError:
    logger.warning("jellyfin connection error: %s", err)
    return SourceError(
        ErrorCode.source_unavailable, log_detail=f"jellyfin connection error: {err!r}"
    )


def _raise_for_status(resp: httpx.Response, item: str) -> None:
    """Map a Jellyfin HTTP status to the error vocabulary.

    404 -> item_unavailable (the item/collection is gone); 401/403 -> the source
    can't serve (bad/missing key is a source problem, not an item problem); any
    other >=400 -> source_unavailable. Upstream detail stays log-only.
    """
    status = resp.status_code
    if status < 400:
        return
    if status == 404:
        raise _UpstreamStatus(
            ErrorCode.item_unavailable, f"jellyfin 404 for {item!r}", status
        )
    raise _UpstreamStatus(
        ErrorCode.source_unavailable, f"jellyfin status {status} for {item!r}", status
    )
