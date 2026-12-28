import pytest

from app.crypto import source_aad
from app.errors import ErrorCode
from app.sources import FakeSource, SourceType, register_source_type
from app.types.source import Range, SourceError
from tests.conftest import add_source, run_sql

ITEM = "fake-item"


async def _read_all(stream) -> bytes:
    out = b""
    async for chunk in stream.aiter_bytes():
        out += chunk
    return out


async def test_full_read_returns_fixture_bytes():
    data = b"boopboop" * 4096
    src = FakeSource(data=data)
    async with await src.open(ITEM, None) as stream:
        body = await _read_all(stream)
    assert body == data
    assert stream.content_length == len(data)
    assert stream.total_size == len(data)
    assert stream.content_range is None


async def test_ranged_read_returns_slice_and_facts():
    data = bytes(range(256)) * 4
    src = FakeSource(data=data)
    async with await src.open(ITEM, Range(start=10, end=19)) as stream:
        body = await _read_all(stream)
    assert body == data[10:20]
    assert stream.content_length == 10
    assert stream.content_range == (10, 19, len(data))
    assert stream.total_size == len(data)


async def test_range_clamped_to_object_end():
    data = b"x" * 100
    src = FakeSource(data=data)
    async with await src.open(ITEM, Range(start=90, end=999)) as stream:
        body = await _read_all(stream)
    assert body == data[90:]
    assert stream.content_range == (90, 99, 100)
    assert stream.content_length == 10


async def test_reports_duration():
    src = FakeSource(duration=180)
    assert await src.duration(ITEM) == 180


async def test_none_duration_mode():
    src = FakeSource(duration=None)
    assert await src.duration(ITEM) is None


async def test_members_expands_collection():
    src = FakeSource(collections={"col-1": ["a", "b", "c"]})
    assert await src.members("col-1") == ["a", "b", "c"]


async def test_members_unknown_collection_is_item_unavailable():
    src = FakeSource()
    with pytest.raises(SourceError) as exc:
        await src.members("nope")
    assert exc.value.code is ErrorCode.item_unavailable


async def test_members_empty_collection_is_item_unavailable():
    src = FakeSource(collections={"col-empty": []})
    with pytest.raises(SourceError) as exc:
        await src.members("col-empty")
    assert exc.value.code is ErrorCode.item_unavailable


async def test_members_source_unavailable_mode():
    src = FakeSource(fail_with=ErrorCode.source_unavailable)
    with pytest.raises(SourceError) as exc:
        await src.members("col-1")
    assert exc.value.code is ErrorCode.source_unavailable


async def test_item_unavailable_on_unknown_item():
    src = FakeSource()
    with pytest.raises(SourceError) as exc:
        await src.open("missing", None)
    assert exc.value.code is ErrorCode.item_unavailable


async def test_source_unavailable_mode():
    src = FakeSource(fail_with=ErrorCode.source_unavailable)
    with pytest.raises(SourceError) as exc:
        await src.open(ITEM, None)
    assert exc.value.code is ErrorCode.source_unavailable
    # Also on the pre-stream duration path.
    with pytest.raises(SourceError) as exc2:
        await src.duration(ITEM)
    assert exc2.value.code is ErrorCode.source_unavailable


async def test_unavailable_detail_is_log_only():
    # The error carries a log-only detail; it is not the client message surface.
    # The client message is built from the code alone.
    src = FakeSource(fail_with=ErrorCode.source_unavailable)
    with pytest.raises(SourceError) as exc:
        await src.duration(ITEM)
    err = exc.value
    assert err.log_detail is not None
    assert isinstance(err.code, ErrorCode)


async def test_cleanup_runs_on_context_exit():
    src = FakeSource()
    async with await src.open(ITEM, None) as stream:
        assert stream.closed is False
    assert stream.closed is True
    assert src.last_stream is stream


# --- Browsing ---


def _ids(page) -> list[str]:
    return [node.id for node in page.items]


async def test_fake_roots_and_children():
    src = FakeSource()
    assert [n.id for n in await src.roots()] == ["lib-music"]
    page = await src.children("artist-a", 10, 0)
    assert _ids(page) == ["album-1"]
    assert page.next_offset is None
    album = page.items[0]
    assert (album.type, album.kind, album.browsable) == ("album", "collection", True)


async def test_fake_pages_by_next_offset():
    src = FakeSource()
    first = await src.children("album-1", 3, 0)
    assert (_ids(first), first.next_offset) == (["track-1", "track-2", "track-3"], 3)
    last = await src.children("album-1", 3, 6)
    assert (_ids(last), last.next_offset) == (["track-7"], None)
    track = last.items[0]
    assert (track.kind, track.browsable) == ("item", False)


async def test_fake_short_page_is_not_the_last():
    src = FakeSource()
    page = await src.children("lib-music", 3, 0)
    assert _ids(page) == ["folder-1", "artist-a"]
    assert page.next_offset == 3
    rest = await src.children("lib-music", 3, 3)
    assert _ids(rest) == ["album-1", "playlist-1", "collection-1"]
    assert rest.next_offset is None


async def test_fake_unknown_parent_is_item_unavailable():
    with pytest.raises(SourceError) as exc:
        await FakeSource().children("nope", 10, 0)
    assert exc.value.code is ErrorCode.item_unavailable


async def test_fake_search_is_case_insensitive():
    page = await FakeSource().search("ONE", 10, 0)
    assert _ids(page) == ["folder-1", "album-1", "playlist-1", "collection-1"]
    assert page.truncated is False


async def test_fake_search_truncates_at_its_cap():
    page = await FakeSource().search("track", 10, 0)
    assert _ids(page) == ["track-1", "track-2", "track-3", "track-4", "track-5"]
    assert page.truncated is True
    assert page.next_offset is None


async def test_fake_lookup_leaves_out_unknown_ids():
    found = await FakeSource().lookup(["track-1", "gone", "album-1"])
    assert sorted(found) == ["album-1", "track-1"]
    assert found["track-1"].title == "Track 1"


async def test_fake_check_passes():
    await FakeSource().check()


@pytest.mark.parametrize(
    "call",
    [
        lambda s: s.check(),
        lambda s: s.roots(),
        lambda s: s.children("lib-music", 10, 0),
        lambda s: s.search("x", 10, 0),
        lambda s: s.lookup(["track-1"]),
    ],
)
async def test_fake_browse_fail_with(call):
    src = FakeSource(fail_with=ErrorCode.source_unavailable)
    with pytest.raises(SourceError) as exc:
        await call(src)
    assert exc.value.code is ErrorCode.source_unavailable


# --- Registry ---


async def _registry_error(services, source_id) -> ErrorCode:
    with pytest.raises(SourceError) as exc:
        await services.sources.get(source_id)
    return exc.value.code


async def test_registry_builds_live_enabled_source(services):
    add_source(services.env.db_path, 1)
    assert isinstance(await services.sources.get(1), FakeSource)


@pytest.mark.parametrize(
    "row", [{}, {"enabled": False}, {"deleted": True}, {"type": "nope"}]
)
async def test_registry_refuses_unusable_source(services, row):
    if row:
        add_source(services.env.db_path, 1, **row)
    assert await _registry_error(services, 1) is ErrorCode.source_unavailable


async def test_registry_caches_and_rebuilds_on_change(services):
    db_path = services.env.db_path
    add_source(db_path, 1)
    first = await services.sources.get(1)
    assert await services.sources.get(1) is first
    run_sql(db_path, "UPDATE media_sources SET base_url = 'http://moved' WHERE id = 1")
    assert await services.sources.get(1) is not first


async def test_registry_decrypts_credential_bound_to_source(services):
    seen = {}

    def build(row, secret, options, cache):
        seen[row.id] = (secret, options)
        return FakeSource()

    register_source_type(SourceType(name="capture", build=build))
    db_path = services.env.db_path
    sealed = services.keyring.encrypt("api-key-1", source_aad(1))
    add_source(
        db_path, 1, type="capture", settings='{"user_id": "u"}', secret_encrypted=sealed
    )
    # The same ciphertext copied to another source must not decrypt there.
    add_source(db_path, 2, type="capture", secret_encrypted=sealed)

    await services.sources.get(1)
    assert seen[1] == ("api-key-1", {"user_id": "u"})
    assert await _registry_error(services, 2) is ErrorCode.source_unavailable


@pytest.mark.parametrize("failure", [None, ErrorCode.source_unavailable])
async def test_registry_check_calls_check_on_a_disabled_row(services, failure):
    built: list[FakeSource] = []

    def build(row, secret, options, cache):
        built.append(FakeSource(fail_with=failure))
        return built[-1]

    register_source_type(SourceType(name="checking", build=build))
    add_source(services.env.db_path, 1, type="checking", enabled=False)
    if failure is None:
        await services.sources.check(1)
    else:
        with pytest.raises(SourceError) as exc:
            await services.sources.check(1)
        assert exc.value.code is failure
    assert len(built) == 1
