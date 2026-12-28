"""app/db/source_items.py and the caches built on it."""

import pytest

from app.db import source_items
from app.db.source_items import CachedItem
from app.sources.cache import DbItemCache, MemoryItemCache
from tests.conftest import add_source, query

NOW = "2026-11-21T10:00:00.000Z"
LATER = "2026-11-21T11:00:00.000Z"


@pytest.fixture
def two_sources(env, services):
    add_source(env.db_path, 1)
    add_source(env.db_path, 2)
    return services


async def _put(services, source_id, items, now=NOW):
    async with services.db.write() as conn:
        await source_items.put_items(conn, source_id, items, now)


async def _get(services, source_id, ids):
    async with services.db.read() as conn:
        return await source_items.get_items(conn, source_id, ids)


async def test_put_and_get_lowercase_ids(two_sources):
    await _put(
        two_sources, 1, {"ABC": CachedItem("Audio"), "def": CachedItem("Folder")}
    )
    found = await _get(two_sources, 1, ["abc", "DEF", "missing"])
    assert found == {"abc": CachedItem("Audio"), "def": CachedItem("Folder")}
    assert await _get(two_sources, 2, ["abc"]) == {}


async def test_a_type_upsert_keeps_the_boxset_answer(two_sources, env):
    await _put(two_sources, 1, {"b": CachedItem("BoxSet", "e1", True)})
    await _put(two_sources, 1, {"b": CachedItem("BoxSet")}, now=LATER)
    assert await _get(two_sources, 1, ["b"]) == {"b": CachedItem("BoxSet", "e1", True)}
    assert query(env.db_path, "SELECT checked_at FROM source_items") == [(NOW,)]


async def test_a_new_answer_replaces_the_old_one(two_sources, env):
    await _put(two_sources, 1, {"b": CachedItem("BoxSet", "e1", True)})
    await _put(two_sources, 1, {"b": CachedItem("BoxSet", "e2", False)}, now=LATER)
    assert await _get(two_sources, 1, ["b"]) == {"b": CachedItem("BoxSet", "e2", False)}
    assert query(env.db_path, "SELECT checked_at FROM source_items") == [(LATER,)]


async def test_the_same_id_twice_in_one_put_is_one_row(two_sources, env):
    await _put(two_sources, 1, {"x": CachedItem("Audio"), "X": CachedItem("Audio")})
    assert query(env.db_path, "SELECT count(*) FROM source_items") == [(1,)]


async def test_drop_and_clear(two_sources):
    await _put(two_sources, 1, {"a": CachedItem("Audio"), "b": CachedItem("Audio")})
    await _put(two_sources, 2, {"a": CachedItem("Audio")})
    async with two_sources.db.write() as conn:
        await source_items.drop_item(conn, 1, "A")
    assert list(await _get(two_sources, 1, ["a", "b"])) == ["b"]
    async with two_sources.db.write() as conn:
        await source_items.clear(conn, 1)
    assert await _get(two_sources, 1, ["a", "b"]) == {}
    assert list(await _get(two_sources, 2, ["a"])) == ["a"]


@pytest.mark.parametrize("make", ["memory", "db"])
async def test_both_caches_merge_the_same_way(two_sources, make):
    cache = MemoryItemCache() if make == "memory" else DbItemCache(two_sources.db, 1)
    await cache.put({"B": CachedItem("BoxSet", "e1", True), "t": CachedItem("Audio")})
    await cache.put({"b": CachedItem("BoxSet")})
    assert await cache.get(["b", "T", "none"]) == {
        "b": CachedItem("BoxSet", "e1", True),
        "t": CachedItem("Audio"),
    }
    await cache.drop("B")
    assert await cache.get(["b"]) == {}
