"""GET /api/sources/{id}/items, through the fake's default tree."""

import pytest

from app.errors import ErrorCode
from app.sources import FakeSource, SourceType, register_source_type
from tests.conftest import add_source, member_headers, owner_headers

NODE_FIELDS = {"id", "title", "subtitle", "type", "kind", "browsable"}


@pytest.fixture
def fake(client):
    add_source(client.db_path, 1)
    return owner_headers(client)


def _browse(client, headers, source_id=1, **params):
    return client.get(f"/api/sources/{source_id}/items", params=params, headers=headers)


def _ids(r) -> list[str]:
    assert r.status_code == 200, r.text
    return [node["id"] for node in r.json()["items"]]


def _assert_error(r, status, code, field=None):
    assert r.status_code == status, r.text
    assert r.json()["code"] == code
    assert r.json().get("field") == field


def test_roots(client, fake):
    r = _browse(client, fake, limit=1, offset=5)
    assert r.json() == {
        "items": [
            {
                "id": "lib-music",
                "title": "Music",
                "subtitle": None,
                "type": "library",
                "kind": None,
                "browsable": True,
            }
        ],
        "next_offset": None,
        "truncated": False,
    }


def test_children_carry_the_node_shape(client, fake):
    r = _browse(client, fake, parent="artist-a")
    (album,) = r.json()["items"]
    assert set(album) == NODE_FIELDS
    assert album | {"id": ""} == {
        "id": "",
        "title": "Album One",
        "subtitle": "Artist A",
        "type": "album",
        "kind": "collection",
        "browsable": True,
    }


def test_children_page_by_next_offset(client, fake):
    first = _browse(client, fake, parent="album-1", limit=3)
    assert _ids(first) == ["track-1", "track-2", "track-3"]
    assert first.json()["next_offset"] == 3
    last = _browse(client, fake, parent="album-1", limit=3, offset=6)
    assert _ids(last) == ["track-7"]
    assert last.json()["next_offset"] is None
    track = last.json()["items"][0]
    assert (track["kind"], track["browsable"]) == ("item", False)


def test_a_short_page_isnt_the_last(client, fake):
    r = _browse(client, fake, parent="lib-music", limit=3)
    assert _ids(r) == ["folder-1", "artist-a"]
    assert r.json()["next_offset"] == 3


def test_search(client, fake):
    r = _browse(client, fake, search="  one ")
    assert _ids(r) == ["folder-1", "album-1", "playlist-1", "collection-1"]
    assert r.json()["truncated"] is False


def test_search_truncated(client, fake):
    r = _browse(client, fake, search="track")
    assert len(_ids(r)) == 5
    assert r.json()["truncated"] is True


def test_an_unknown_parent_is_item_unavailable(client, fake):
    _assert_error(_browse(client, fake, parent="gone"), 404, "item_unavailable")


@pytest.mark.parametrize(
    ("params", "field"),
    [
        ({"parent": "album-1", "search": "x"}, "search"),
        ({"parent": ""}, "parent"),
        ({"parent": "x" * 257}, "parent"),
        ({"parent": "a\nb"}, "parent"),
        ({"search": "   "}, "search"),
        ({"search": "x" * 101}, "search"),
        ({"search": "a\u0007b"}, "search"),
        ({"limit": 0}, "limit"),
        ({"limit": 201}, "limit"),
        ({"offset": -1}, "offset"),
    ],
)
def test_validation(client, fake, params, field):
    _assert_error(_browse(client, fake, **params), 422, "invalid_request", field)


def test_limits_are_inclusive(client, fake):
    assert _browse(client, fake, parent="x" * 256).status_code == 404
    assert _browse(client, fake, search="x" * 100).status_code == 200


@pytest.mark.parametrize("row", [{"deleted": True}, None])
def test_an_unknown_or_deleted_source_is_not_found(client, row):
    if row is not None:
        add_source(client.db_path, 1, **row)
    _assert_error(_browse(client, owner_headers(client)), 404, "not_found")


def test_a_disabled_source_is_unavailable(client):
    add_source(client.db_path, 1, enabled=False)
    _assert_error(_browse(client, owner_headers(client)), 502, "source_unavailable")


def test_a_failing_source_keeps_its_detail_to_the_log(client, caplog):
    def build(row, secret, options, cache):
        return FakeSource(fail_with=ErrorCode.source_unavailable)

    register_source_type(SourceType(name="failing", build=build))
    add_source(client.db_path, 1, type="failing")
    r = _browse(client, owner_headers(client), parent="lib-music")
    _assert_error(r, 502, "source_unavailable")
    assert "fake forced" not in r.text
    assert "fake forced" in caplog.text


def test_browsing_needs_mappings_edit(client, fake):
    assert _browse(client, member_headers(client, "mappings.edit")).status_code == 200


def test_sources_manage_alone_cant_browse(client, fake):
    _assert_error(
        _browse(client, member_headers(client, "sources.manage")), 403, "forbidden"
    )


def test_browsing_needs_a_session(client, fake):
    assert _browse(client, {}).status_code == 401


def test_errors_raised_by_the_adapter_map_to_their_code(client):
    def build(row, secret, options, cache):
        return FakeSource(fail_with=ErrorCode.item_unavailable)

    register_source_type(SourceType(name="missing", build=build))
    add_source(client.db_path, 1, type="missing")
    _assert_error(_browse(client, owner_headers(client)), 404, "item_unavailable")
