"""app/db/mappings.py list and detail queries."""

import pytest

from app.db import mappings
from app.db.sorting import Sort
from tests.conftest import T, add_device, add_entry, add_mapping, add_source, run_sql

LIVE, DISABLED, GONE = 1, 2, 3
LATER = "2026-11-14T09:30:00.000Z"


@pytest.fixture
def db_path(env, services):
    add_source(env.db_path, LIVE)
    add_source(env.db_path, DISABLED, enabled=False)
    add_source(env.db_path, GONE, deleted=True)
    return env.db_path


async def _page(services, *, limit=100, offset=0, sort=None, **filters):
    async with services.db.read() as conn:
        page = await mappings.list_mappings(
            conn, sort=sort or Sort(), limit=limit, offset=offset, **filters
        )
        return page, await mappings.count_mappings(conn, **filters)


async def _ids(services, **kw):
    page, total = await _page(services, **kw)
    return [m.id for m in page], total


async def _detail(services, mapping_id):
    async with services.db.read() as conn:
        return await mappings.get_detail(conn, mapping_id)


async def test_summary_counts(services, db_path):
    add_device(db_path, "box-a")
    add_device(db_path, "box-b", revoked=True)
    add_device(db_path, "box-c", deleted=True)
    add_mapping(
        db_path,
        1,
        "zelda",
        name="Zelda",
        all_devices=False,
        devices=("box-a", "box-b", "box-c"),
    )
    add_entry(db_path, 1, 1, LIVE, "ok", status="ok")
    add_entry(db_path, 2, 1, LIVE, "missing", status="missing")
    add_entry(db_path, 3, 1, DISABLED, "disabled")
    add_entry(db_path, 4, 1, GONE, "gone-and-missing", status="missing")
    add_entry(db_path, 5, 1, DISABLED, "deleted", status="missing", deleted=True)
    add_mapping(db_path, 2, "empty")

    page, total = await _page(services)

    assert total == 2
    assert page == [
        mappings.MappingSummary(
            id=1,
            slug="zelda",
            name="Zelda",
            all_devices=False,
            device_count=2,
            play_order="random",
            play_type="one",
            entry_count=4,
            missing_count=2,
            unusable_count=2,
            updated_at=T,
        ),
        mappings.MappingSummary(
            id=2,
            slug="empty",
            name="empty",
            all_devices=True,
            device_count=0,
            play_order="random",
            play_type="one",
            entry_count=0,
            missing_count=0,
            unusable_count=0,
            updated_at=T,
        ),
    ]


async def test_counts_are_per_mapping(services, db_path):
    add_device(db_path, "box-a")
    add_mapping(db_path, 1, "one", devices=("box-a",))
    add_mapping(db_path, 2, "two")
    add_entry(db_path, 1, 1, LIVE, "a")
    add_entry(db_path, 2, 2, LIVE, "a", status="missing")
    add_entry(db_path, 3, 2, DISABLED, "b")

    page, _ = await _page(services)

    assert [
        (m.device_count, m.entry_count, m.missing_count, m.unusable_count) for m in page
    ] == [(1, 1, 0, 0), (0, 2, 1, 1)]


async def test_needs_attention(services, db_path):
    add_mapping(db_path, 1, "healthy")
    add_entry(db_path, 1, 1, LIVE, "a", status="ok")
    add_mapping(db_path, 2, "empty")
    add_mapping(db_path, 3, "only-deleted")
    add_entry(db_path, 2, 3, LIVE, "a", deleted=True)
    add_mapping(db_path, 4, "missing")
    add_entry(db_path, 3, 4, LIVE, "a", status="missing")
    add_mapping(db_path, 5, "unusable")
    add_entry(db_path, 4, 5, GONE, "a", status="ok")
    add_mapping(db_path, 6, "unknown-status")
    add_entry(db_path, 5, 6, LIVE, "a")

    assert await _ids(services, needs_attention=True) == ([2, 3, 4, 5], 4)
    assert await _ids(services, needs_attention=False) == ([1, 2, 3, 4, 5, 6], 6)


@pytest.fixture
def named(db_path):
    add_mapping(db_path, 1, "zelda", name="Zelda Songs")
    add_mapping(db_path, 2, "kart-100", name="Mario")
    add_mapping(db_path, 3, "fun", name="100% Fun")
    add_mapping(db_path, 4, "ab", name="a_b")
    add_mapping(db_path, 5, "a1b", name="aXb")
    return db_path


@pytest.mark.parametrize(
    "search, expected",
    [
        ("zel", [1]),
        ("ZELDA", [1]),
        ("songs", [1]),
        ("kart", [2]),
        ("100", [2, 3]),
        ("100%", [3]),
        ("%", [3]),
        ("_", [4]),
        ("a_b", [4]),
        ("nothing", []),
    ],
)
async def test_search(services, named, search, expected):
    assert await _ids(services, search=search) == (expected, len(expected))


async def test_search_and_needs_attention_combine(services, named):
    add_entry(named, 1, 1, LIVE, "a", status="ok")

    assert await _ids(services, search="100", needs_attention=True) == ([2, 3], 2)
    assert await _ids(services, search="zel", needs_attention=True) == ([], 0)


@pytest.fixture
def sortable(db_path):
    add_mapping(db_path, 1, "m-b", name="b", updated_at=LATER)
    add_mapping(db_path, 2, "m-c", name="A")
    add_mapping(db_path, 3, "m-a", name="c", updated_at=LATER)
    add_mapping(db_path, 4, "m-d", name="a")
    return db_path


@pytest.mark.parametrize(
    "field, ascending",
    [
        ("id", [1, 2, 3, 4]),
        ("name", [2, 4, 1, 3]),
        ("slug", [3, 1, 2, 4]),
        ("updated_at", [2, 4, 1, 3]),
    ],
)
async def test_sort(services, sortable, field, ascending):
    assert await _ids(services, sort=Sort(field)) == (ascending, 4)
    descending, _ = await _ids(services, sort=Sort(field, descending=True))
    assert descending == ascending[::-1]


async def test_paging(services, sortable):
    assert await _ids(services, sort=Sort("name"), limit=2, offset=1) == ([4, 1], 4)


async def test_detail(services, db_path):
    add_device(db_path, "box-b")
    add_device(db_path, "box-a")
    add_device(db_path, "box-gone", deleted=True)
    add_mapping(
        db_path,
        1,
        "zelda",
        name="Zelda",
        all_devices=False,
        devices=("box-b", "box-gone", "box-a"),
    )
    add_entry(db_path, 10, 1, LIVE, "pos1", position=1, title="Track", status="ok")
    add_entry(db_path, 11, 1, DISABLED, "pos0-later", created_at=LATER)
    add_entry(db_path, 12, 1, GONE, "pos0-tie-b", kind="collection")
    add_entry(db_path, 9, 1, LIVE, "pos0-tie-a")
    add_entry(db_path, 8, 1, LIVE, "deleted", deleted=True)
    run_sql(
        db_path,
        "UPDATE mapping_entries SET status_checked_at = ? WHERE id = 10",
        (LATER,),
    )

    detail = await _detail(services, 1)

    assert detail.id == 1
    assert detail.created_at == T
    assert (detail.device_count, detail.entry_count, detail.unusable_count) == (
        2,
        4,
        2,
    )
    assert detail.device_ids == ("box-a", "box-b")
    assert [e.id for e in detail.entries] == [9, 12, 11, 10]
    by_id = {e.id: e for e in detail.entries}
    assert by_id[10] == mappings.EntryDetail(
        id=10,
        source_id=LIVE,
        source_name="Source 1",
        source_usable=True,
        item="pos1",
        kind="item",
        title="Track",
        status="ok",
        status_checked_at=LATER,
    )
    assert (by_id[11].source_name, by_id[11].source_usable) == ("Source 2", False)
    assert (by_id[12].source_name, by_id[12].source_usable) == (None, False)
    assert by_id[12].kind == "collection"
    assert by_id[9].title is None
    assert by_id[9].status_checked_at is None


async def test_detail_of_empty_mapping(services, db_path):
    add_mapping(db_path, 1, "empty")

    detail = await _detail(services, 1)

    assert (detail.device_ids, detail.entries, detail.all_devices) == ((), (), True)


async def test_detail_of_unknown_mapping(services, db_path):
    assert await _detail(services, 99) is None
