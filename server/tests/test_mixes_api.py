"""/api/mixes: list, detail and create."""

import re

import pytest

from app.routes.api import mixes as mix_routes
from tests.conftest import (
    MEMBER_ID,
    T,
    add_device,
    add_entry,
    add_mix,
    add_source,
    member_headers,
    owner_headers,
    query,
)

SUMMARY_FIELDS = {
    "id",
    "slug",
    "name",
    "owner",
    "public",
    "all_devices",
    "device_count",
    "play_order",
    "play_type",
    "entry_count",
    "missing_count",
    "unusable_count",
    "updated_at",
}
DETAIL_FIELDS = SUMMARY_FIELDS | {
    "device_ids",
    "hidden_device_count",
    "entries",
    "created_at",
    "can_edit",
}
SERVER_OWNER = {"id": 1, "display_name": "owner"}
ENTRY_FIELDS = {
    "id",
    "source_id",
    "source_name",
    "source_usable",
    "item",
    "kind",
    "title",
    "status",
    "status_checked_at",
}


def _assert_error(r, status, code, field=None):
    assert r.status_code == status, r.text
    assert r.json()["code"] == code
    assert r.json().get("field") == field


def _ids(r) -> list[int]:
    assert r.status_code == 200, r.text
    return [m["id"] for m in r.json()["items"]]


def _create(client, headers, **body):
    return client.post("/api/mixes", json={"name": "Zelda", **body}, headers=headers)


# Permissions


@pytest.mark.parametrize(
    ("method", "path"),
    [("get", "/api/mixes"), ("get", "/api/mixes/1"), ("post", "/api/mixes")],
)
def test_requires_login(client, method, path):
    assert client.request(method.upper(), path).status_code == 401


def test_sources_manage_may_not_create(client):
    headers = member_headers(client, "sources.manage")
    r = client.post("/api/mixes", json={"name": "Zelda"}, headers=headers)
    _assert_error(r, 403, "forbidden")


def test_mixes_edit_may_list_read_and_create(client):
    headers = member_headers(client, "mixes.edit")
    r = _create(client, headers)
    assert r.status_code == 201, r.text
    mix_id = r.json()["id"]
    assert r.json()["owner"] == {"id": MEMBER_ID, "display_name": "Member"}
    assert _ids(client.get("/api/mixes", headers=headers)) == [mix_id]
    assert client.get(f"/api/mixes/{mix_id}", headers=headers).status_code == 200
    assert query(
        client.db_path,
        "SELECT owner_id, public, created_by, updated_by FROM mixes WHERE id = ?",
        (mix_id,),
    ) == [(MEMBER_ID, 0, MEMBER_ID, MEMBER_ID)]


# List


@pytest.fixture
def owner(client):
    return owner_headers(client)


def test_list_shape(client, owner):
    add_source(client.db_path, 1)
    add_source(client.db_path, 2, enabled=False)
    add_device(client.db_path, "box-a")
    add_mix(client.db_path, 1, "zelda", name="Zelda", all_devices=False)
    add_mix(client.db_path, 2, "empty", devices=("box-a",))
    add_entry(client.db_path, 1, 1, 1, "a", status="missing")
    add_entry(client.db_path, 2, 1, 2, "b")

    r = client.get("/api/mixes", headers=owner)

    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["total"], body["limit"], body["offset"]) == (2, 50, 0)
    first, second = body["items"]
    assert set(first) == SUMMARY_FIELDS
    assert first == {
        "id": 1,
        "slug": "zelda",
        "name": "Zelda",
        "owner": SERVER_OWNER,
        "public": False,
        "all_devices": False,
        "device_count": 0,
        "play_order": "random",
        "play_type": "one",
        "entry_count": 2,
        "missing_count": 1,
        "unusable_count": 1,
        "updated_at": T,
    }
    assert (second["all_devices"], second["device_count"]) == (True, 1)


@pytest.fixture
def several(client, owner):
    add_source(client.db_path, 1)
    add_mix(client.db_path, 1, "zelda", name="Zelda")
    add_entry(client.db_path, 1, 1, 1, "a", status="ok")
    add_mix(client.db_path, 2, "mario", name="mario")
    add_mix(client.db_path, 3, "bed-100", name="Bedtime")
    return owner


@pytest.mark.parametrize(
    "params, expected",
    [
        ({}, [1, 2, 3]),
        ({"search": "ZEL"}, [1]),
        ({"search": "  100  "}, [3]),
        ({"search": "   "}, [1, 2, 3]),
        ({"search": ""}, [1, 2, 3]),
        ({"needs_attention": "true"}, [2, 3]),
        ({"needs_attention": "false"}, [1, 2, 3]),
        ({"search": "o", "needs_attention": "true"}, [2]),
        ({"sort": "name"}, [3, 2, 1]),
        ({"sort": "slug", "order": "desc"}, [1, 2, 3]),
        ({"sort": "updated_at"}, [1, 2, 3]),
        ({"sort": "name", "limit": 1, "offset": 1}, [2]),
    ],
)
def test_list_filters_and_sorts(client, several, params, expected):
    r = client.get("/api/mixes", params=params, headers=several)
    assert _ids(r) == expected
    if "limit" not in params:
        assert r.json()["total"] == len(expected)


def test_list_total_counts_past_the_page(client, several):
    r = client.get("/api/mixes", params={"limit": 1}, headers=several)
    assert (len(r.json()["items"]), r.json()["total"]) == (1, 3)


@pytest.mark.parametrize("search", ["x" * 101, "a\nb"])
def test_list_rejects_bad_searches(client, owner, search):
    r = client.get("/api/mixes", params={"search": search}, headers=owner)
    _assert_error(r, 422, "invalid_request", "search")


def test_list_search_up_to_the_limit(client, owner):
    r = client.get("/api/mixes", params={"search": "x" * 100}, headers=owner)
    assert _ids(r) == []


def test_list_rejects_unknown_sort(client, owner):
    r = client.get("/api/mixes", params={"sort": "entry_count"}, headers=owner)
    _assert_error(r, 422, "invalid_request", "sort")


# Detail


def test_detail(client, owner):
    add_source(client.db_path, 1)
    add_source(client.db_path, 2, deleted=True)
    add_device(client.db_path, "box-b")
    add_device(client.db_path, "box-a")
    add_mix(client.db_path, 1, "zelda", all_devices=False, devices=("box-b", "box-a"))
    add_entry(client.db_path, 1, 1, 1, "track", position=1, title="Song")
    add_entry(client.db_path, 2, 1, 2, "album", kind="collection", position=0)

    r = client.get("/api/mixes/1", headers=owner)

    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) == DETAIL_FIELDS
    assert body["device_ids"] == ["box-a", "box-b"]
    assert (body["hidden_device_count"], body["can_edit"]) == (0, True)
    assert body["created_at"] == T
    assert [set(e) for e in body["entries"]] == [ENTRY_FIELDS, ENTRY_FIELDS]
    assert body["entries"] == [
        {
            "id": 2,
            "source_id": 2,
            "source_name": None,
            "source_usable": False,
            "item": "album",
            "kind": "collection",
            "title": None,
            "status": "unknown",
            "status_checked_at": None,
        },
        {
            "id": 1,
            "source_id": 1,
            "source_name": "Source 1",
            "source_usable": True,
            "item": "track",
            "kind": "item",
            "title": "Song",
            "status": "unknown",
            "status_checked_at": None,
        },
    ]


def test_detail_of_unknown_mix(client, owner):
    _assert_error(client.get("/api/mixes/9", headers=owner), 404, "not_found")


# Create


def test_create(client, owner):
    r = _create(client, owner, name="  Zelda Songs  ")

    assert r.status_code == 201, r.text
    body = r.json()
    assert set(body) == DETAIL_FIELDS
    assert body | {"id": 0, "created_at": "", "updated_at": ""} == {
        "id": 0,
        "slug": "zelda-songs",
        "name": "Zelda Songs",
        "owner": SERVER_OWNER,
        "public": False,
        "all_devices": True,
        "device_count": 0,
        "play_order": "random",
        "play_type": "one",
        "entry_count": 0,
        "missing_count": 0,
        "unusable_count": 0,
        "device_ids": [],
        "hidden_device_count": 0,
        "entries": [],
        "created_at": "",
        "updated_at": "",
        "can_edit": True,
    }
    assert body["created_at"] == body["updated_at"]
    assert client.get(f"/api/mixes/{body['id']}", headers=owner).json() == body


def test_create_with_a_given_slug_normalizes_it(client, owner):
    r = _create(client, owner, slug="  Boop/Zelda_1 ")
    assert r.status_code == 201, r.text
    assert r.json()["slug"] == "boop/zelda_1"


@pytest.mark.parametrize("slug", [None, "", "   "])
def test_create_without_a_slug_proposes_one(client, owner, slug):
    r = _create(client, owner, name="Pokémon Café!", slug=slug)
    assert r.status_code == 201, r.text
    assert r.json()["slug"] == "pokemon-cafe"


def test_create_from_an_emoji_name(client, owner):
    first = _create(client, owner, name="🎵🎶").json()["slug"]
    second = _create(client, owner, name="🎵").json()["slug"]
    assert first == "mix"
    assert re.fullmatch(r"mix-[a-z0-9]{6}", second)


def test_proposed_slug_gets_a_suffix_when_taken(client, owner):
    add_mix(client.db_path, 1, "zelda")
    r = _create(client, owner, name="Zelda")
    assert r.status_code == 201, r.text
    assert re.fullmatch(r"zelda-[a-z0-9]{6}", r.json()["slug"])


def test_suffix_retries_until_free(client, owner, monkeypatch):
    add_mix(client.db_path, 1, "zelda")
    add_mix(client.db_path, 2, "zelda-taken1")
    candidates = iter(["zelda-taken1", "zelda-free01"])
    monkeypatch.setattr(mix_routes, "with_suffix", lambda _: next(candidates))
    r = _create(client, owner, name="Zelda")
    assert r.status_code == 201, r.text
    assert r.json()["slug"] == "zelda-free01"


def test_suffix_retries_are_bounded(client, owner, monkeypatch):
    add_mix(client.db_path, 1, "zelda")
    add_mix(client.db_path, 2, "zelda-taken1")
    calls = []

    def taken(slug):
        calls.append(slug)
        return "zelda-taken1"

    monkeypatch.setattr(mix_routes, "with_suffix", taken)
    r = _create(client, owner, name="Zelda")
    _assert_error(r, 409, "conflict", "slug")
    assert len(calls) == mix_routes.SUFFIX_ATTEMPTS
    assert query(client.db_path, "SELECT count(*) FROM mixes") == [(2,)]


def test_a_given_slug_that_is_taken_is_a_conflict(client, owner):
    add_mix(client.db_path, 1, "boop/zelda")
    r = _create(client, owner, slug="BOOP/Zelda")
    _assert_error(r, 409, "conflict", "slug")
    assert r.json()["message"] == "is taken"
    assert query(client.db_path, "SELECT count(*) FROM mixes") == [(1,)]


@pytest.mark.parametrize("slug", ["boop zelda", "pokémon", "a+b", "x" * 129])
def test_create_rejects_invalid_slugs(client, owner, slug):
    _assert_error(_create(client, owner, slug=slug), 422, "invalid_request", "slug")


def test_create_accepts_the_longest_slug(client, owner):
    r = _create(client, owner, slug="x" * 128)
    assert r.status_code == 201, r.text


@pytest.mark.parametrize("name", ["", "   ", "x" * 101, "a\nb", "a\u2028b"])
def test_create_rejects_invalid_names(client, owner, name):
    _assert_error(_create(client, owner, name=name), 422, "invalid_request", "name")


def test_create_normalizes_the_name(client, owner):
    r = _create(client, owner, name="Cafe\u0301", slug="cafe")
    assert r.json()["name"] == "Caf\u00e9"


def test_create_accepts_the_longest_name(client, owner):
    r = _create(client, owner, name="x" * 100)
    assert r.status_code == 201, r.text
    assert r.json()["slug"] == "x" * 100


def test_create_requires_a_name(client, owner):
    r = client.post("/api/mixes", json={"slug": "zelda"}, headers=owner)
    _assert_error(r, 422, "invalid_request", "name")
