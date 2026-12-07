"""Deterministic in-memory source for downstream tests.

Serves fixed bytes with Range support, reports a configurable duration (or
None), browses a small in-memory tree, and can simulate `item_unavailable` /
`source_unavailable`. No external dependencies so dependent tests stay stable.
"""

from collections.abc import AsyncIterator
from dataclasses import dataclass, field

from app.errors import ErrorCode
from app.types.source import (
    BrowseNode,
    BrowsePage,
    NodeKind,
    NodeType,
    Range,
    SeedRun,
    SourceError,
)

_CONTENT_TYPE = "audio/mpeg"
_CHUNK = 64 * 1024


@dataclass(frozen=True)
class FakeTree:
    """A browsable library. A `children` list may name ids that aren't in
    `nodes`; they're dropped from the page, as a real adapter drops types it
    can't use, which makes that page short without being the last."""

    nodes: dict[str, BrowseNode]
    roots: tuple[str, ...]
    children: dict[str, tuple[str, ...]] = field(default_factory=dict)
    # More search matches than this sets `truncated`.
    search_cap: int = 5


def _node(
    node_id: str,
    title: str,
    node_type: NodeType,
    kind: NodeKind | None = None,
    subtitle: str | None = None,
) -> BrowseNode:
    return BrowseNode(
        id=node_id,
        title=title,
        type=node_type,
        kind=kind,
        browsable=node_type != "track",
        subtitle=subtitle,
    )


def _default_tree() -> FakeTree:
    tracks = [
        _node(f"track-{n}", f"Track {n}", "track", "item", "Artist A · Album One")
        for n in range(1, 8)
    ]
    loose = _node("track-8", "Loose Track", "track", "item", "Artist B")
    nodes = [
        _node("lib-music", "Music", "library"),
        _node("folder-1", "Folder One", "folder"),
        _node("artist-a", "Artist A", "artist"),
        _node("album-1", "Album One", "album", "collection", "Artist A"),
        _node("playlist-1", "Playlist One", "playlist", "collection"),
        _node("collection-1", "Collection One", "collection", "collection"),
        *tracks,
        loose,
    ]
    return FakeTree(
        nodes={n.id: n for n in nodes},
        roots=("lib-music",),
        children={
            "lib-music": (
                "folder-1",
                "artist-a",
                "video-1",
                "album-1",
                "playlist-1",
                "collection-1",
            ),
            "folder-1": ("track-8",),
            "artist-a": ("album-1",),
            "album-1": tuple(t.id for t in tracks),
            "playlist-1": ("track-3", "track-1"),
            "collection-1": ("album-1", "track-8"),
        },
    )


class _FakeStream:
    """An open ranged read over in-memory bytes; async context manager so the
    close path is exercised exactly like a real upstream connection."""

    def __init__(self, data: bytes, byte_range: Range | None) -> None:
        self.content_type = _CONTENT_TYPE
        self.total_size = len(data)
        if byte_range is None:
            self._slice = data
            self.content_length = len(data)
            self.content_range = None
        else:
            start = max(0, byte_range.start)
            end = min(byte_range.end, len(data) - 1)
            self._slice = data[start : end + 1]
            self.content_length = len(self._slice)
            self.content_range = (start, end, len(data))
        self.closed = False

    async def aiter_bytes(self) -> AsyncIterator[bytes]:
        for i in range(0, len(self._slice), _CHUNK):
            yield self._slice[i : i + _CHUNK]

    async def __aenter__(self) -> "_FakeStream":
        return self

    async def __aexit__(self, *exc: object) -> None:
        self.closed = True


class FakeSource:
    """A `Source` over fixed bytes.

    `fail_with` forces every call to raise that unavailable code; otherwise a
    read for a missing `known_item` raises `item_unavailable`.
    """

    def __init__(
        self,
        data: bytes = b"boop" * 1024,
        duration: int | None = 180,
        known_item: str = "fake-item",
        fail_with: ErrorCode | None = None,
        collections: dict[str, list[str]] | None = None,
        tree: FakeTree | None = None,
    ) -> None:
        self._data = data
        self._duration = duration
        self._known_item = known_item
        self._fail_with = fail_with
        # collection id -> member item ids; empty list simulates an empty
        # collection (surfaces as item_unavailable on expand).
        self._collections = collections or {}
        self._tree = tree or _default_tree()
        # Exposed so tests can assert the last opened stream was closed.
        self.last_stream: _FakeStream | None = None

    def _guard(self, item: str) -> None:
        if self._fail_with is not None:
            raise SourceError(self._fail_with, log_detail=f"fake forced {item!r}")
        if item != self._known_item:
            raise SourceError(
                ErrorCode.item_unavailable, log_detail=f"no such fake item {item!r}"
            )

    async def open(self, item: str, byte_range: Range | None) -> _FakeStream:
        self._guard(item)
        stream = _FakeStream(self._data, byte_range)
        self.last_stream = stream
        return stream

    async def duration(self, item: str) -> int | None:
        self._guard(item)
        return self._duration

    async def members(self, collection: str) -> list[str]:
        if self._fail_with is not None:
            raise SourceError(self._fail_with, log_detail=f"fake forced {collection!r}")
        members = self._collections.get(collection)
        if members is None:
            raise SourceError(
                ErrorCode.item_unavailable,
                log_detail=f"no such fake collection {collection!r}",
            )
        if not members:
            raise SourceError(
                ErrorCode.item_unavailable,
                log_detail=f"empty fake collection {collection!r}",
            )
        return list(members)

    def _forced(self, what: str) -> None:
        if self._fail_with is not None:
            raise SourceError(self._fail_with, log_detail=f"fake forced {what}")

    async def check(self) -> None:
        self._forced("check")

    async def roots(self) -> list[BrowseNode]:
        self._forced("roots")
        return [self._tree.nodes[i] for i in self._tree.roots]

    async def children(self, parent: str, limit: int, offset: int) -> BrowsePage:
        self._forced(f"children of {parent!r}")
        if parent not in self._tree.nodes:
            raise SourceError(
                ErrorCode.item_unavailable, log_detail=f"no such fake node {parent!r}"
            )
        return self._page(list(self._tree.children.get(parent, ())), limit, offset)

    async def search(self, query: str, limit: int, offset: int) -> BrowsePage:
        self._forced("search")
        needle = query.casefold()
        matches = [
            i for i, node in self._tree.nodes.items() if needle in node.title.casefold()
        ]
        cap = self._tree.search_cap
        page = self._page(matches[:cap], limit, offset)
        return BrowsePage(page.items, page.next_offset, truncated=len(matches) > cap)

    async def lookup(self, items: list[str]) -> dict[str, BrowseNode]:
        self._forced("lookup")
        return {i: self._tree.nodes[i] for i in items if i in self._tree.nodes}

    async def seed(self, run: SeedRun) -> None:
        self._forced("seed")
        total = len(self._tree.nodes)
        await run.progress(total, total)

    def _page(self, ids: list[str], limit: int, offset: int) -> BrowsePage:
        window = ids[offset : offset + limit]
        end = offset + limit
        return BrowsePage(
            items=tuple(self._tree.nodes[i] for i in window if i in self._tree.nodes),
            next_offset=end if end < len(ids) else None,
        )


def _build_fake(row, secret, options, cache) -> "FakeSource":
    return FakeSource()
