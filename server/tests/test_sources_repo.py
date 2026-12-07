"""app/db/sources.py and base URL normalization."""

import dataclasses

import pytest

from app.db import sources
from app.db.sorting import Sort
from app.sources.urls import BaseUrlProblem, normalize_base_url
from tests.conftest import (
    T,
    add_entry,
    add_mapping,
    add_source,
    add_user,
    query,
    run_sql,
)

ADMIN = 2
NOW = "2026-11-21T10:00:00.000Z"


@pytest.fixture
def db_path(env, services):
    add_user(env.db_path, ADMIN, "Admin")
    return env.db_path


async def _create(services, name="Home", base_url="http://jf", **kw):
    async with services.db.write() as conn:
        return await sources.create(
            conn,
            type=kw.get("type", "jellyfin"),
            name=name,
            base_url=base_url,
            settings=kw.get("settings", "{}"),
            actor=ADMIN,
            now=NOW,
        )


async def _summary(services, source_id):
    async with services.db.read() as conn:
        return await sources.get_summary(conn, source_id)


async def _list(services, sort=None, *, limit=100, offset=0):
    async with services.db.read() as conn:
        page = await sources.list_sources(
            conn, limit=limit, offset=offset, sort=sort or Sort()
        )
        return [s.id for s in page], await sources.count_sources(conn)


async def _update(services, source_id, **changes):
    async with services.db.write() as conn:
        await sources.update_source(
            conn, source_id, sources.SourceChanges(**changes), ADMIN, NOW
        )


def test_name_key_folds_case_fully():
    assert sources.name_key("Straße") == sources.name_key("STRASSE")
    assert sources.name_key("Cafe\u0301") == sources.name_key("CAFÉ")


async def test_create_and_summary(services, db_path):
    source_id = await _create(services, name="Home", settings='{"user_id":"u"}')

    assert await _summary(services, source_id) == sources.SourceSummary(
        id=source_id,
        type="jellyfin",
        name="Home",
        base_url="http://jf",
        settings={"user_id": "u"},
        enabled=True,
        secret_set=False,
        entry_count=0,
        created_at=NOW,
        updated_at=NOW,
    )
    assert query(
        db_path,
        "SELECT name_key, created_by, updated_by FROM media_sources WHERE id = ?",
        (source_id,),
    ) == [("home", ADMIN, ADMIN)]


async def test_summary_never_carries_the_ciphertext(services, db_path):
    add_source(db_path, 1, secret_encrypted="sealed")
    summary = await _summary(services, 1)
    assert summary is not None
    assert summary.secret_set is True
    assert "sealed" not in repr(summary)
    assert "secret_encrypted" not in {f.name for f in dataclasses.fields(summary)}


async def test_bad_settings_json_reads_as_empty(services, db_path):
    add_source(db_path, 1, settings="[1]")
    add_source(db_path, 2, settings="not json")
    add_source(db_path, 3, settings='{"a": "x", "b": 1}')
    assert (await _summary(services, 1)).settings == {}
    assert (await _summary(services, 2)).settings == {}
    assert (await _summary(services, 3)).settings == {"a": "x"}


async def test_name_taken_ignores_case(services, db_path):
    await _create(services, name="Home", base_url="http://a")
    with pytest.raises(sources.NameTaken):
        await _create(services, name="HOME", base_url="http://b")


async def test_endpoint_taken_per_type(services, db_path):
    await _create(services, name="A", base_url="http://jf")
    with pytest.raises(sources.EndpointTaken):
        await _create(services, name="B", base_url="http://jf")
    await _create(services, name="C", base_url="http://jf", type="other")


async def test_a_delete_frees_name_and_endpoint(services, db_path):
    first = await _create(services, name="Home", base_url="http://jf")
    async with services.db.write() as conn:
        assert await sources.soft_delete(conn, first, ADMIN, NOW) is True

    second = await _create(services, name="home", base_url="http://jf")
    assert second != first


async def test_update_changes_only_what_differs(services, db_path):
    source_id = await _create(services)
    later = "2026-11-22T10:00:00.000Z"

    async with services.db.write() as conn:
        await sources.update_source(
            conn, source_id, sources.SourceChanges(name="Home"), ADMIN, later
        )
    assert (await _summary(services, source_id)).updated_at == NOW

    async with services.db.write() as conn:
        await sources.update_source(
            conn,
            source_id,
            sources.SourceChanges(
                name="Living room",
                base_url="http://other",
                settings='{"user_id":"x"}',
                enabled=False,
            ),
            ADMIN,
            later,
        )
    summary = await _summary(services, source_id)
    assert (summary.name, summary.base_url, summary.settings, summary.enabled) == (
        "Living room",
        "http://other",
        {"user_id": "x"},
        False,
    )
    assert summary.updated_at == later
    assert query(
        db_path, "SELECT name_key FROM media_sources WHERE id = ?", (source_id,)
    ) == [("living room",)]


async def test_update_conflicts(services, db_path):
    await _create(services, name="Home", base_url="http://a")
    other = await _create(services, name="Other", base_url="http://b")

    with pytest.raises(sources.NameTaken):
        await _update(services, other, name="home")
    with pytest.raises(sources.EndpointTaken):
        await _update(services, other, base_url="http://a")


async def test_update_on_a_deleted_source_does_nothing(services, db_path):
    add_source(db_path, 1, deleted=True)
    await _update(services, 1, name="Back")
    assert query(db_path, "SELECT name FROM media_sources WHERE id = 1") == [
        ("Source 1",)
    ]


async def test_soft_delete_drops_the_credential(services, db_path):
    add_source(db_path, 1, secret_encrypted="sealed")
    async with services.db.write() as conn:
        assert await sources.soft_delete(conn, 1, ADMIN, NOW) is True
        assert await sources.soft_delete(conn, 1, ADMIN, NOW) is False

    assert query(
        db_path,
        "SELECT secret_encrypted, deleted_at, deleted_by FROM media_sources",
    ) == [(None, NOW, ADMIN)]
    assert await _summary(services, 1) is None
    async with services.db.read() as conn:
        assert await sources.get(conn, 1) is None


def _cache_rows(db_path, source_id):
    items = query(
        db_path, f"SELECT count(*) FROM source_items WHERE source_id = {source_id}"
    )
    seeds = query(
        db_path, f"SELECT count(*) FROM source_seeds WHERE source_id = {source_id}"
    )
    return items[0][0], seeds[0][0]


def _fill_cache(db_path, source_id):
    run_sql(
        db_path,
        "INSERT INTO source_items (source_id, item_id, type) VALUES (?, 'a', 'Audio')",
        (source_id,),
    )
    run_sql(
        db_path,
        "INSERT INTO source_seeds (source_id, state, started_at) VALUES (?, 'done', ?)",
        (source_id, NOW),
    )


async def test_soft_delete_clears_the_item_cache_and_seed(services, db_path):
    add_source(db_path, 1)
    add_source(db_path, 2)
    _fill_cache(db_path, 1)
    _fill_cache(db_path, 2)
    async with services.db.write() as conn:
        await sources.soft_delete(conn, 1, ADMIN, NOW)
    assert _cache_rows(db_path, 1) == (0, 0)
    assert _cache_rows(db_path, 2) == (1, 1)


async def test_only_a_url_change_clears_the_item_cache(services, db_path):
    add_source(db_path, 1)
    _fill_cache(db_path, 1)
    await _update(
        services, 1, name="Renamed", settings='{"user_id":"u2"}', enabled=False
    )
    assert _cache_rows(db_path, 1) == (1, 1)
    await _update(services, 1, base_url="http://elsewhere")
    assert _cache_rows(db_path, 1) == (0, 1)


async def test_set_secret_stamps_the_actor(services, db_path):
    add_source(db_path, 1)
    add_source(db_path, 2, deleted=True)
    async with services.db.write() as conn:
        assert await sources.set_secret(conn, 1, "sealed", actor=ADMIN, now=NOW)
        assert not await sources.set_secret(conn, 2, "sealed", actor=ADMIN, now=NOW)
        assert await sources.set_secret(conn, 1, None, actor=None, now=NOW)

    assert query(
        db_path, "SELECT secret_encrypted, updated_at, updated_by FROM media_sources"
    ) == [(None, NOW, None), (None, T, None)]


async def test_entry_count_counts_live_entries(services, db_path):
    add_source(db_path, 1)
    add_source(db_path, 2)
    add_mapping(db_path, 1, "boop/a")
    add_mapping(db_path, 2, "boop/b")
    add_entry(db_path, 1, 1, 1, "x")
    add_entry(db_path, 2, 2, 1, "y")
    add_entry(db_path, 3, 2, 1, "z")
    add_entry(db_path, 4, 2, 2, "x")
    run_sql(db_path, "UPDATE mapping_entries SET deleted_at = ? WHERE id = 3", (T,))

    assert (await _summary(services, 1)).entry_count == 2
    assert (await _summary(services, 2)).entry_count == 1


async def test_list_sorts_and_pages(services, db_path):
    for name, url in [("beta", "http://b"), ("Alpha", "http://a"), ("Ça", "http://c")]:
        await _create(services, name=name, base_url=url)
    add_source(db_path, 9, deleted=True)

    assert await _list(services) == ([1, 2, 3], 3)
    assert await _list(services, Sort("id", descending=True)) == ([3, 2, 1], 3)
    assert await _list(services, Sort("name")) == ([2, 1, 3], 3)
    assert await _list(services, Sort("name", descending=True)) == ([3, 1, 2], 3)
    assert await _list(services, Sort("name"), limit=1, offset=1) == ([1], 3)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("http://jf", "http://jf"),
        ("  HTTP://JellyFin.Local:8096/  ", "http://jellyfin.local:8096"),
        ("https://jf.example/jellyfin/", "https://jf.example/jellyfin"),
        ("https://jf.example/Media//", "https://jf.example/Media"),
        ("http://jf:80", "http://jf"),
        ("https://jf:443/x", "https://jf/x"),
        ("http://jf:443", "http://jf:443"),
        ("https://jf:80", "https://jf:80"),
        ("http://[::1]:8096/", "http://[::1]:8096"),
        ("http://[FE80::1]", "http://[fe80::1]"),
        ("http://jf:", "http://jf"),
    ],
)
def test_normalizes(raw, expected):
    assert normalize_base_url(raw) == expected


@pytest.mark.parametrize(
    ("raw", "problem"),
    [
        ("", "is required"),
        ("   ", "is required"),
        ("jf.local", "must start with http:// or https://"),
        ("ftp://jf", "must start with http:// or https://"),
        ("http:jf", "must start with http:// or https://"),
        ("http:/jf", "must start with http:// or https://"),
        ("http://", "must include a host"),
        ("http://:8096", "must include a host"),
        ("http://user:pw@jf", "must not contain a username or password"),
        ("http://user@jf", "must not contain a username or password"),
        ("http://jf/?", "must not have a query or fragment"),
        ("http://jf/#", "must not have a query or fragment"),
        ("http://jf/?a=1", "must not have a query or fragment"),
        ("http://jf/a b", "must not contain spaces or control characters"),
        ("http://jf/\x00", "must not contain spaces or control characters"),
        ("http://jf:99999", "has an invalid port"),
        ("http://jf:port", "has an invalid port"),
        ("http://[::1", "must be a valid URL"),
        ("http://jf/" + "a" * 2048, "must be 1 to 2048 characters"),
    ],
)
def test_rejects(raw, problem):
    with pytest.raises(BaseUrlProblem) as caught:
        normalize_base_url(raw)
    assert str(caught.value) == problem
