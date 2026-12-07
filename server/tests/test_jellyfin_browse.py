"""Jellyfin browsing and `members()`, against the trimmed responses in
tests/fixtures/jellyfin through httpx.MockTransport."""

import json
from collections.abc import Callable
from pathlib import Path

import httpx2 as httpx
import pytest

from app.errors import ErrorCode
from app.sources import JellyfinSource
from app.sources.cache import CachedItem, DbItemCache, ItemCache, MemoryItemCache
from app.types.source import SourceError
from tests.conftest import add_source

FIXTURES = Path(__file__).parent / "fixtures" / "jellyfin"
BASE = "http://jellyfin.test"
USER = "0123456789abcdef0123456789abcdef"

MUSIC = "7e64e319657a9516ec78490da03edccb"
COLLECTIONS = "9d7ad6afe9afa2dab1a2f6e00ad28fa6"
PLAYLISTS_VIEW = "57643c0e21dfc91db64900153d4c6876"
ARTIST_WITH_FOLDER = "820bbdb261e7c30e5067df951d54cd96"
ARTIST_FROM_TAGS = "716d89e14ddb8b32a95d4e690bf373ac"
ALBUM = "e7c3895ebe73785a7b73490a51920dd8"
PLAYLIST = "d9565cb187bfbfd926bc1306d12cc7b6"
BOXSET = "badb9717a8d1b377c858bda2da285a34"
WICKED = "1056a2131594927b35f247ef6dbf4351"
BABY_SHARK = "7f8825980aba93fb61b6b50c7e48c916"
OLD_MACDONALD = "9f091fb21107d38a573afa8b30602156"
MISSING = "00000000000000000000000000000000"

Respond = Callable[[httpx.Request], httpx.Response]


def fixture(name: str) -> dict:
    return json.loads((FIXTURES / f"{name}.json").read_text())


def page(*items: dict, total: int | None = None) -> dict:
    return {
        "Items": list(items),
        "TotalRecordCount": len(items) if total is None else total,
        "StartIndex": 0,
    }


def item(item_id: str, item_type: str) -> dict:
    return {"Id": item_id, "Type": item_type, "Name": f"{item_type} {item_id[:4]}"}


class FakeJellyfin:
    """Routes by path and query parameters, in the order they were added.
    A parameter set to None must be absent from the request."""

    def __init__(self) -> None:
        self.routes: list[tuple[str, dict, dict | Respond]] = []
        self.requests: list[httpx.Request] = []

    def on(self, path: str, response: dict | Respond, **params: str | None) -> None:
        self.routes.append((path, params, response))

    def typed(self, item_id: str, item_type: str) -> None:
        self.on("/Items", page(item(item_id, item_type)), ids=item_id)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        for path, params, response in self.routes:
            if request.url.path != path:
                continue
            if all(request.url.params.get(k) == v for k, v in params.items()):
                if callable(response):
                    return response(request)
                return httpx.Response(200, json=response)
        raise AssertionError(f"unexpected request {request.url}")

    def sent(self, **params: str) -> list[httpx.Request]:
        return [
            r
            for r in self.requests
            if all(r.url.params.get(k) == v for k, v in params.items())
        ]


def source(
    jf: FakeJellyfin, *, user_id: str | None = USER, cache: ItemCache | None = None
) -> JellyfinSource:
    client = httpx.AsyncClient(base_url=BASE, transport=httpx.MockTransport(jf))
    return JellyfinSource(
        BASE, "secret-key", user_id=user_id, client=client, cache=cache
    )


def ids(nodes) -> list[str]:
    return [node.id for node in nodes]


def status(code: int) -> Respond:
    return lambda request: httpx.Response(code, text="upstream detail")


# --- roots ---


async def test_roots_are_the_users_music_views():
    jf = FakeJellyfin()
    jf.on("/UserViews", fixture("user_views"), userId=USER)
    roots = await source(jf).roots()
    assert ids(roots) == [MUSIC, COLLECTIONS, PLAYLISTS_VIEW]
    assert [r.title for r in roots] == ["Music", "Collections", "Playlists"]
    assert {(r.type, r.kind, r.browsable) for r in roots} == {("library", None, True)}


async def test_no_music_views_is_an_empty_list():
    jf = FakeJellyfin()
    movies = fixture("user_views")["Items"][0]
    jf.on("/UserViews", page(movies))
    assert await source(jf).roots() == []


# --- children ---


async def test_library_children_map_types_and_subtitles():
    jf = FakeJellyfin()
    jf.typed(MUSIC, "CollectionFolder")
    jf.on("/Items", fixture("library_children"), parentId=MUSIC)
    result = await source(jf).children(MUSIC, 50, 0)

    assert [(n.title, n.type, n.kind, n.subtitle) for n in result.items] == [
        ("Eminem", "album", "collection", "Lyrical Lemonade"),
        ("tts", "folder", None, None),
        ("The Wiggles", "artist", None, None),
        ("The Wiggles Nursery Rhymes", "album", "collection", "Super Simple Songs"),
    ]
    assert result.next_offset is None
    params = jf.sent(parentId=MUSIC)[0].url.params
    assert params["userId"] == USER
    assert (params["startIndex"], params["limit"]) == ("0", "50")
    assert (params["enableImages"], params["enableUserData"]) == ("false", "false")
    assert "includeItemTypes" not in params
    assert "recursive" not in params


async def test_types_seen_on_a_page_need_no_lookup():
    jf = FakeJellyfin()
    jf.on("/UserViews", fixture("user_views"))
    jf.on("/Items", fixture("library_children"), parentId=MUSIC)
    src = source(jf)
    await src.roots()
    await src.children(MUSIC, 50, 0)
    assert jf.sent(ids=MUSIC) == []


async def test_album_pages_by_next_offset():
    jf = FakeJellyfin()
    jf.typed(ALBUM, "MusicAlbum")
    jf.on("/Items", fixture("album_children_page"), parentId=ALBUM, startIndex="2")
    jf.on("/Items", page(item(BABY_SHARK, "Audio"), total=19), parentId=ALBUM)
    src = source(jf)

    middle = await src.children(ALBUM, 3, 2)
    assert middle.next_offset == 5
    assert [n.subtitle for n in middle.items] == [
        "Martin and Rose Music · Icky Sticky Bubble Gum",
        "Super Simple Songs · Old MacDonald Had a Farm & More Kids Songs",
        "Nursery Rhymes Band · Nursery Rhymes Classics",
    ]
    assert {(n.type, n.kind, n.browsable) for n in middle.items} == {
        ("track", "item", False)
    }
    last = await src.children(ALBUM, 3, 18)
    assert last.next_offset is None


async def test_artist_with_a_folder_lists_the_folder():
    jf = FakeJellyfin()
    jf.typed(ARTIST_WITH_FOLDER, "MusicArtist")
    jf.on("/Items", fixture("artist_folder_children"), parentId=ARTIST_WITH_FOLDER)
    result = await source(jf).children(ARTIST_WITH_FOLDER, 50, 0)
    assert [(n.title, n.subtitle) for n in result.items] == [
        ("I Had a Little Turtle", "HooplaKidz · I Had A Little Turtle"),
        ("Ms Rachel - Wheels on the Bus Song [_A2AXZkqEP4]", None),
    ]
    assert jf.sent(albumArtistIds=ARTIST_WITH_FOLDER) == []


async def test_artist_without_a_folder_lists_its_albums():
    jf = FakeJellyfin()
    jf.typed(ARTIST_FROM_TAGS, "MusicArtist")
    jf.on("/Items", fixture("empty"), parentId=ARTIST_FROM_TAGS)
    jf.on(
        "/Items",
        fixture("artist_albums"),
        albumArtistIds=ARTIST_FROM_TAGS,
        includeItemTypes="MusicAlbum",
        recursive="true",
    )
    result = await source(jf).children(ARTIST_FROM_TAGS, 50, 0)
    assert ids(result.items) == [ALBUM]


async def test_playlist_children_keep_playlist_order():
    jf = FakeJellyfin()
    jf.typed(PLAYLIST, "Playlist")
    jf.on(f"/Playlists/{PLAYLIST}/Items", fixture("playlist_items"), userId=USER)
    result = await source(jf).children(PLAYLIST, 50, 0)
    assert ids(result.items) == [OLD_MACDONALD, BABY_SHARK]


async def test_boxset_children_are_its_direct_members():
    jf = FakeJellyfin()
    jf.typed(BOXSET, "BoxSet")
    jf.on("/Items", fixture("boxset_children"), parentId=BOXSET, userId=USER)
    result = await source(jf).children(BOXSET, 50, 0)
    assert [(n.title, n.type) for n in result.items] == [("Eminem", "album")]


async def test_unusable_types_are_dropped_and_names_fall_back_to_ids():
    jf = FakeJellyfin()
    jf.typed(MUSIC, "CollectionFolder")
    nameless = {"Id": BABY_SHARK, "Type": "Audio"}
    jf.on(
        "/Items",
        page(item(MISSING, "Movie"), item(OLD_MACDONALD, "MusicVideo"), nameless),
        parentId=MUSIC,
    )
    result = await source(jf).children(MUSIC, 50, 0)
    assert [(n.id, n.title) for n in result.items] == [(BABY_SHARK, BABY_SHARK)]


async def test_an_unknown_parent_is_item_unavailable():
    jf = FakeJellyfin()
    jf.on("/Items", fixture("empty"), ids=MISSING)
    with pytest.raises(SourceError) as exc:
        await source(jf).children(MISSING, 50, 0)
    assert exc.value.code is ErrorCode.item_unavailable


@pytest.mark.parametrize("parent", ["not-an-id", "../System/Info", f"{MISSING}x"])
async def test_a_parent_that_isnt_an_id_never_reaches_jellyfin(parent):
    jf = FakeJellyfin()
    with pytest.raises(SourceError) as exc:
        await source(jf).children(parent, 50, 0)
    assert exc.value.code is ErrorCode.item_unavailable
    assert jf.requests == []


async def test_a_deleted_parent_with_a_cached_type_is_item_unavailable():
    jf = FakeJellyfin()
    jf.on("/UserViews", fixture("user_views"))
    jf.on("/Items", status(400), parentId=MUSIC)
    jf.on("/Items", fixture("empty"), ids=MUSIC)
    src = source(jf)
    await src.roots()
    with pytest.raises(SourceError) as exc:
        await src.children(MUSIC, 50, 0)
    assert exc.value.code is ErrorCode.item_unavailable
    assert len(jf.sent(ids=MUSIC)) == 1


async def test_a_failure_on_a_parent_that_still_exists_stands():
    jf = FakeJellyfin()
    jf.on("/UserViews", fixture("user_views"))
    jf.on("/Items", status(400), parentId=MUSIC)
    jf.typed(MUSIC, "CollectionFolder")
    src = source(jf)
    await src.roots()
    with pytest.raises(SourceError) as exc:
        await src.children(MUSIC, 50, 0)
    assert exc.value.code is ErrorCode.source_unavailable


# --- box sets ---


def _collections(jf: FakeJellyfin, collections_page: dict | None = None) -> None:
    jf.typed(COLLECTIONS, "CollectionFolder")
    jf.on(
        "/Items",
        collections_page or fixture("collections_page"),
        parentId=COLLECTIONS,
        startIndex="150",
        fields="Etag",
    )
    jf.on("/Items", fixture("boxset_audio_count"), parentId=WICKED, limit="0")
    jf.on("/Items", fixture("empty"), limit="0", includeItemTypes="Audio")


async def test_boxsets_without_audio_are_dropped_from_a_page():
    jf = FakeJellyfin()
    _collections(jf)
    result = await source(jf).children(COLLECTIONS, 50, 150)
    assert ids(result.items) == [WICKED]
    assert result.next_offset is None
    probes = jf.sent(limit="0")
    assert len(probes) == 11
    assert all(p.url.params.get("recursive") == "true" for p in probes)


async def test_probe_answers_are_reused_while_the_etag_matches():
    jf = FakeJellyfin()
    _collections(jf)
    src = source(jf)
    await src.children(COLLECTIONS, 50, 150)
    jf.requests.clear()
    again = await src.children(COLLECTIONS, 50, 150)
    assert ids(again.items) == [WICKED]
    assert jf.sent(limit="0") == []


async def test_a_changed_etag_probes_again():
    jf = FakeJellyfin()
    _collections(jf)
    src = source(jf)
    await src.children(COLLECTIONS, 50, 150)

    changed = fixture("collections_page")
    for raw in changed["Items"]:
        if raw["Id"] == WICKED:
            raw["Etag"] = "0" * 32
    jf.routes.clear()
    _collections(jf, changed)
    jf.requests.clear()
    await src.children(COLLECTIONS, 50, 150)
    assert [p.url.params["parentId"] for p in jf.sent(limit="0")] == [WICKED]


async def test_a_boxset_without_an_etag_is_probed_every_time():
    jf = FakeJellyfin()
    bare = fixture("collections_page")
    for raw in bare["Items"]:
        raw.pop("Etag")
    _collections(jf, bare)
    src = source(jf)
    await src.children(COLLECTIONS, 50, 150)
    jf.requests.clear()
    await src.children(COLLECTIONS, 50, 150)
    assert len(jf.sent(limit="0")) == 11


# --- filling pages ---


SETS = [f"{n:032x}" for n in range(7)]


def _sets_library(jf: FakeJellyfin, with_audio: set[str]) -> None:
    jf.typed(COLLECTIONS, "CollectionFolder")

    def listing(request: httpx.Request) -> httpx.Response:
        start = int(request.url.params["startIndex"])
        count = int(request.url.params["limit"])
        window = SETS[start : start + count]
        return httpx.Response(
            200,
            json=page(*(item(i, "BoxSet") for i in window), total=len(SETS)),
        )

    jf.on("/Items", listing, parentId=COLLECTIONS)
    for set_id in with_audio:
        jf.on("/Items", fixture("boxset_audio_count"), parentId=set_id, limit="0")
    jf.on("/Items", fixture("empty"), limit="0")


def _listings(jf: FakeJellyfin) -> list[tuple[str, str]]:
    return [
        (r.url.params["startIndex"], r.url.params["limit"])
        for r in jf.sent(parentId=COLLECTIONS)
    ]


async def test_a_page_keeps_fetching_past_empty_upstream_pages():
    jf = FakeJellyfin()
    _sets_library(jf, {SETS[5]})
    result = await source(jf).children(COLLECTIONS, 2, 0)
    assert ids(result.items) == [SETS[5]]
    assert result.next_offset is None
    assert _listings(jf) == [("0", "2"), ("2", "2"), ("4", "2"), ("6", "2")]


async def test_a_filled_page_stops_at_the_limit():
    jf = FakeJellyfin()
    _sets_library(jf, {SETS[1], SETS[4], SETS[5]})
    result = await source(jf).children(COLLECTIONS, 2, 0)
    assert ids(result.items) == [SETS[1], SETS[4]]
    assert result.next_offset == 5
    assert _listings(jf) == [("0", "2"), ("2", "2"), ("4", "2")]

    rest = await source(jf).children(COLLECTIONS, 2, 5)
    assert (ids(rest.items), rest.next_offset) == ([SETS[5]], None)


async def test_a_full_first_page_needs_one_request():
    jf = FakeJellyfin()
    _sets_library(jf, set(SETS))
    result = await source(jf).children(COLLECTIONS, 3, 0)
    assert (len(result.items), result.next_offset) == (3, 3)
    assert _listings(jf) == [("0", "3")]


async def test_nothing_with_audio_is_an_empty_last_page():
    jf = FakeJellyfin()
    _sets_library(jf, set())
    result = await source(jf).children(COLLECTIONS, 50, 0)
    assert (result.items, result.next_offset) == ((), None)


# --- throttling ---


class Clock:
    def __init__(self) -> None:
        self.t = 1_000_000.0
        self.waits: list[float] = []

    def now(self) -> float:
        return self.t

    async def sleep(self, seconds: float) -> None:
        self.waits.append(seconds)
        self.t += seconds


def timed(jf: FakeJellyfin, clock: Clock) -> JellyfinSource:
    client = httpx.AsyncClient(base_url=BASE, transport=httpx.MockTransport(jf))
    return JellyfinSource(
        BASE,
        "secret-key",
        user_id=USER,
        client=client,
        sleep=clock.sleep,
        now=clock.now,
    )


def throttled_then(body: dict, *, retry_after: str | None, times: int = 1) -> Respond:
    calls = {"n": 0}

    def respond(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] <= times:
            headers = {} if retry_after is None else {"Retry-After": retry_after}
            return httpx.Response(429, headers=headers)
        return httpx.Response(200, json=body)

    return respond


async def test_a_short_retry_after_is_waited_out_once():
    jf, clock = FakeJellyfin(), Clock()
    jf.on("/UserViews", throttled_then(fixture("user_views"), retry_after="3"))
    roots = await timed(jf, clock).roots()
    assert len(roots) == 3
    assert clock.waits == [3.0]


@pytest.mark.parametrize(("retry_after", "times"), [("10", 1), (None, 1), ("2", 2)])
async def test_other_throttling_fails_an_interactive_call(retry_after, times):
    jf, clock = FakeJellyfin(), Clock()
    jf.on(
        "/UserViews",
        throttled_then(fixture("user_views"), retry_after=retry_after, times=times),
    )
    with pytest.raises(SourceError) as exc:
        await timed(jf, clock).roots()
    assert exc.value.code is ErrorCode.source_unavailable
    assert sum(clock.waits) <= 5


async def test_open_waits_out_a_short_retry_after():
    jf, clock = FakeJellyfin(), Clock()
    jf.on(
        f"/Audio/{BABY_SHARK}/stream",
        lambda r: (
            httpx.Response(200, content=b"audio")
            if len(jf.requests) > 1
            else httpx.Response(503, headers={"Retry-After": "1"})
        ),
    )
    stream = await timed(jf, clock).open(BABY_SHARK, None)
    async with stream:
        pass
    assert clock.waits == [1.0]


async def test_open_fails_on_a_long_retry_after():
    jf, clock = FakeJellyfin(), Clock()
    jf.on(
        f"/Audio/{BABY_SHARK}/stream",
        lambda r: httpx.Response(429, headers={"Retry-After": "60"}),
    )
    with pytest.raises(SourceError) as exc:
        await timed(jf, clock).open(BABY_SHARK, None)
    assert exc.value.code is ErrorCode.source_unavailable
    assert clock.waits == []
    assert len(jf.requests) == 1


async def test_the_database_cache_outlives_the_source(env, services):
    add_source(env.db_path, 1, type="jellyfin")
    jf = FakeJellyfin()
    _collections(jf)
    first = source(jf, cache=DbItemCache(services.db, 1))
    await first.children(COLLECTIONS, 50, 150)

    jf.requests.clear()
    second = source(jf, cache=DbItemCache(services.db, 1))
    result = await second.children(COLLECTIONS, 50, 150)
    assert ids(result.items) == [WICKED]
    assert jf.sent(ids=COLLECTIONS) == []
    assert jf.sent(limit="0") == []


# --- search ---


def _search(jf: FakeJellyfin, music: dict, boxsets: dict) -> None:
    jf.on(
        "/Items",
        music,
        includeItemTypes="Audio,MusicAlbum,Playlist,MusicArtist",
        limit="500",
        recursive="true",
    )
    jf.on("/Items", boxsets, includeItemTypes="BoxSet", limit="100")
    jf.on("/Items", fixture("boxset_audio_count"), parentId=BOXSET, limit="0")
    jf.on("/Items", fixture("empty"), limit="0")


async def test_search_lists_music_then_boxsets_with_audio():
    jf = FakeJellyfin()
    _search(jf, fixture("search_music"), fixture("search_boxsets"))
    result = await source(jf).search("the wheels", 50, 0)

    music_ids = [raw["Id"] for raw in fixture("search_music")["Items"]]
    assert ids(result.items) == [*music_ids, BOXSET]
    assert result.next_offset is None
    assert result.truncated is False
    assert len(jf.sent(searchTerm="the wheels")) == 2
    artist = next(n for n in result.items if n.title == "The Countdown Kids")
    assert (artist.type, artist.kind, artist.browsable) == ("artist", None, True)


@pytest.mark.parametrize("full", ["music", "boxsets"])
async def test_search_is_truncated_when_a_query_hits_its_cap(full):
    jf = FakeJellyfin()
    tracks = page(*(item(f"{n:032x}", "Audio") for n in range(500)))
    sets = page(*(item(f"{n:032x}", "BoxSet") for n in range(100)))
    _search(
        jf,
        tracks if full == "music" else fixture("empty"),
        sets if full == "boxsets" else fixture("empty"),
    )
    result = await source(jf).search("x", 50, 0)
    assert result.truncated is True


async def test_search_past_the_first_page_is_empty():
    jf = FakeJellyfin()
    result = await source(jf).search("x", 50, 50)
    assert (result.items, result.next_offset) == ((), None)
    assert jf.requests == []


# --- lookup ---


async def test_lookup_returns_what_it_found_keyed_as_asked():
    jf = FakeJellyfin()
    jf.on("/Items", fixture("lookup"), userId=USER)
    upper = BABY_SHARK.upper()
    found = await source(jf).lookup([BABY_SHARK, MISSING, PLAYLIST, "nope", upper])

    assert sorted(found) == sorted([BABY_SHARK, PLAYLIST, upper])
    assert found[upper] == found[BABY_SHARK]
    assert found[PLAYLIST].type == "playlist"
    (request,) = jf.requests
    assert request.url.params["ids"] == f"{BABY_SHARK},{MISSING},{PLAYLIST}"


async def test_lookup_sends_at_most_100_ids_at_a_time():
    jf = FakeJellyfin()
    jf.on("/Items", fixture("empty"))
    await source(jf).lookup([f"{n:032x}" for n in range(250)])
    sizes = [len(r.url.params["ids"].split(",")) for r in jf.requests]
    assert sizes == [100, 100, 50]


async def test_lookup_of_nothing_valid_sends_nothing():
    jf = FakeJellyfin()
    assert await source(jf).lookup(["nope", f"{MISSING}-1"]) == {}
    assert jf.requests == []


# --- members ---


async def test_members_of_a_playlist_keep_playlist_order():
    jf = FakeJellyfin()
    jf.typed(PLAYLIST, "Playlist")
    jf.on(f"/Playlists/{PLAYLIST}/Items", fixture("playlist_items"), userId=USER)
    assert await source(jf).members(PLAYLIST) == [OLD_MACDONALD, BABY_SHARK]
    params = jf.sent(startIndex="0")[0].url.params
    assert params["limit"] == "500"


async def test_members_page_until_the_total():
    jf = FakeJellyfin()
    jf.typed(PLAYLIST, "Playlist")
    path = f"/Playlists/{PLAYLIST}/Items"
    extra = item(MISSING, "Audio")
    jf.on(path, page(extra, total=3), startIndex="2")
    jf.on(path, fixture("playlist_items") | {"TotalRecordCount": 3}, startIndex="0")
    assert await source(jf).members(PLAYLIST) == [OLD_MACDONALD, BABY_SHARK, MISSING]


async def test_members_of_a_boxset_drop_repeats_and_send_no_user():
    jf = FakeJellyfin()
    jf.typed(BOXSET, "BoxSet")
    track = fixture("boxset_audio")["Items"][0]
    jf.on(
        "/Items",
        page(track, item(BABY_SHARK, "Audio"), track),
        parentId=BOXSET,
        recursive="true",
        includeItemTypes="Audio",
        userId=None,
    )
    assert await source(jf).members(BOXSET) == [track["Id"], BABY_SHARK]


async def test_members_of_an_album_use_the_recursive_query():
    jf = FakeJellyfin()
    jf.typed(ALBUM, "MusicAlbum")
    jf.on(
        "/Items",
        fixture("album_children_page") | {"TotalRecordCount": 3},
        parentId=ALBUM,
        recursive="true",
        includeItemTypes="Audio",
    )
    members = await source(jf).members(ALBUM)
    assert len(members) == 3


async def test_members_with_no_audio_is_item_unavailable():
    jf = FakeJellyfin()
    jf.typed(BOXSET, "BoxSet")
    jf.on("/Items", fixture("empty"), parentId=BOXSET)
    with pytest.raises(SourceError) as exc:
        await source(jf).members(BOXSET)
    assert exc.value.code is ErrorCode.item_unavailable


async def test_members_of_an_unknown_id_is_item_unavailable():
    jf = FakeJellyfin()
    jf.on("/Items", fixture("empty"), ids=MISSING)
    with pytest.raises(SourceError) as exc:
        await source(jf).members(MISSING)
    assert exc.value.code is ErrorCode.item_unavailable


# --- user_id, check and errors ---


@pytest.mark.parametrize(
    "call",
    [
        lambda s: s.check(),
        lambda s: s.roots(),
        lambda s: s.children(MUSIC, 50, 0),
        lambda s: s.search("x", 50, 0),
        lambda s: s.lookup([MUSIC]),
        lambda s: s.members(PLAYLIST),
    ],
)
async def test_browsing_without_a_user_id_is_source_unavailable(call):
    jf = FakeJellyfin()
    with pytest.raises(SourceError) as exc:
        await call(source(jf, user_id=None))
    assert exc.value.code is ErrorCode.source_unavailable
    assert jf.requests == []


async def test_check_asks_for_system_info_then_the_user():
    jf = FakeJellyfin()
    jf.on("/System/Info", {"Version": "12.4.0"})
    jf.on(f"/Users/{USER}", {"Name": "someone"})
    await source(jf).check()
    assert [r.url.path for r in jf.requests] == ["/System/Info", f"/Users/{USER}"]


@pytest.mark.parametrize(
    ("path", "code"),
    [("/System/Info", 401), (f"/Users/{USER}", 400), (f"/Users/{USER}", 404)],
)
async def test_check_failures_are_source_unavailable(path, code):
    jf = FakeJellyfin()
    jf.on(path, status(code))
    jf.on("/System/Info", {"Version": "12.4.0"})
    with pytest.raises(SourceError) as exc:
        await source(jf).check()
    assert exc.value.code is ErrorCode.source_unavailable


async def test_check_escapes_the_user_id():
    jf = FakeJellyfin()
    jf.on("/System/Info", {"Version": "12.4.0"})
    jf.on("/Users/a/b", {"Name": "someone"})
    await source(jf, user_id="a/b").check()
    assert jf.requests[-1].url.raw_path == b"/Users/a%2Fb"


async def test_check_connection_error_is_source_unavailable():
    def refused(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused")

    jf = FakeJellyfin()
    jf.on("/System/Info", refused)
    with pytest.raises(SourceError) as exc:
        await source(jf).check()
    assert exc.value.code is ErrorCode.source_unavailable


async def test_a_bad_key_while_browsing_is_source_unavailable():
    jf = FakeJellyfin()
    jf.on("/UserViews", status(401))
    with pytest.raises(SourceError) as exc:
        await source(jf).roots()
    assert exc.value.code is ErrorCode.source_unavailable
    assert "upstream detail" not in exc.value.log_detail


# --- seed ---

MOVIE_SET = "07355a4c555138eced15536e648d8095"
SEED_TYPES = "Folder,MusicArtist,MusicAlbum,Playlist,BoxSet,Audio"


class SeedRecorder:
    def __init__(self) -> None:
        self.throttled_since: float | None = None
        self.progress_calls: list[tuple[int, int]] = []
        self.waits: list[tuple[float, float]] = []
        self.recoveries = 0

    async def progress(self, done: int, total: int) -> None:
        self.progress_calls.append((done, total))

    async def waiting(self, retry_at: float, since: float) -> None:
        self.waits.append((retry_at, since))
        self.throttled_since = since

    async def recovered(self) -> None:
        self.recoveries += 1
        self.throttled_since = None


def _seedable(jf: FakeJellyfin, collections: Respond | dict | None = None) -> None:
    jf.on("/UserViews", fixture("user_views"), userId=USER)
    views = {
        MUSIC: [
            item(ALBUM, "MusicAlbum"),
            item(BABY_SHARK, "Audio"),
            item(ARTIST_FROM_TAGS, "MusicArtist"),
        ],
        COLLECTIONS: [
            item(BOXSET, "BoxSet") | {"Etag": "e-box"},
            item(MOVIE_SET, "BoxSet") | {"Etag": "e-movie"},
        ],
        PLAYLISTS_VIEW: [item(PLAYLIST, "Playlist")],
    }
    for view, items in views.items():
        jf.on(
            "/Items",
            page(total=len(items)),
            parentId=view,
            recursive="true",
            limit="0",
            includeItemTypes=SEED_TYPES,
        )
        listing = page(*items)
        if view == COLLECTIONS and collections is not None:
            listing = collections
        jf.on(
            "/Items",
            listing,
            parentId=view,
            recursive="true",
            startIndex="0",
            limit="500",
            includeItemTypes=SEED_TYPES,
            userId=USER,
        )
    jf.on("/Items", fixture("boxset_audio_count"), parentId=BOXSET, limit="0")
    jf.on("/Items", fixture("empty"), parentId=MOVIE_SET, limit="0")


async def test_seed_learns_every_type_and_boxset_answer():
    jf = FakeJellyfin()
    _seedable(jf)
    cache = MemoryItemCache()
    run = SeedRecorder()
    await source(jf, cache=cache).seed(run)

    assert run.progress_calls == [(0, 6), (3, 6), (5, 6), (6, 6), (6, 6)]
    assert cache.items[ALBUM] == CachedItem("MusicAlbum")
    assert cache.items[PLAYLIST] == CachedItem("Playlist")
    assert cache.items[BOXSET] == CachedItem("BoxSet", "e-box", True)
    assert cache.items[MOVIE_SET] == CachedItem("BoxSet", "e-movie", False)
    assert MUSIC in cache.items
    probes = [
        r
        for r in jf.sent(limit="0")
        if r.url.params.get("parentId")
        in (
            BOXSET,
            MOVIE_SET,
        )
    ]
    assert all("userId" not in p.url.params for p in probes)


async def test_after_a_seed_browsing_needs_no_probes_or_lookups():
    jf = FakeJellyfin()
    _seedable(jf)
    cache = MemoryItemCache()
    await source(jf, cache=cache).seed(SeedRecorder())

    jf.requests.clear()
    jf.on(
        "/Items",
        page(
            item(BOXSET, "BoxSet") | {"Etag": "e-box"},
            item(MOVIE_SET, "BoxSet") | {"Etag": "e-movie"},
        ),
        parentId=COLLECTIONS,
        recursive=None,
    )
    result = await source(jf, cache=cache).children(COLLECTIONS, 50, 0)
    assert ids(result.items) == [BOXSET]
    assert [r.url.params.get("parentId") for r in jf.requests] == [COLLECTIONS]


async def test_a_seed_waits_out_throttling():
    jf, clock = FakeJellyfin(), Clock()
    jf.on("/UserViews", throttled_then(fixture("user_views"), retry_after="120"))
    _seedable(jf)
    run = SeedRecorder()
    client = httpx.AsyncClient(base_url=BASE, transport=httpx.MockTransport(jf))
    src = JellyfinSource(
        BASE, "k", user_id=USER, client=client, sleep=clock.sleep, now=clock.now
    )
    await src.seed(run)
    assert clock.waits == [120.0]
    assert run.waits == [(clock.t, clock.t - 120)]
    assert run.recoveries == 1
    assert run.progress_calls[-1] == (6, 6)


async def test_a_boxset_gone_mid_seed_is_skipped():
    jf = FakeJellyfin()
    jf.on("/Items", status(404), parentId=BOXSET, limit="0")
    _seedable(jf)
    cache = MemoryItemCache()
    await source(jf, cache=cache).seed(SeedRecorder())
    assert cache.items[BOXSET] == CachedItem("BoxSet")


async def test_a_bad_key_fails_the_seed():
    jf = FakeJellyfin()
    jf.on("/UserViews", status(401))
    with pytest.raises(SourceError) as exc:
        await source(jf).seed(SeedRecorder())
    assert exc.value.code is ErrorCode.source_unavailable
