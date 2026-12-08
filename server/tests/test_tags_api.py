"""/api/tags: list and detail."""

import pytest

from tests.conftest import (
    add_device,
    add_mapping,
    add_tag,
    member_headers,
    owner_headers,
)

TAG_FIELDS = {
    "id",
    "uid",
    "first_seen_at",
    "first_seen_device_id",
    "first_slug",
    "last_seen_at",
    "last_seen_device_id",
    "last_slug",
    "rewritten",
    "slug_valid",
    "mapping",
}


def _ids(r) -> list[int]:
    assert r.status_code == 200, r.text
    return [tag["id"] for tag in r.json()["items"]]


@pytest.fixture
def tagged(client):
    """Tags 1-5: mapped (messy case and whitespace), unmapped, empty, not a
    BoopBox slug, and rewritten onto a mapping."""
    db = client.db_path
    add_device(db, "box")
    add_device(db, "hall")
    add_mapping(db, 1, "zelda", name="Zelda")
    add_mapping(db, 2, "boop/mario", name="Mario")
    add_tag(db, 1, "04:A1", "  Zelda\n", last_seen_at="2026-01-03T00:00:00.000Z")
    add_tag(db, 2, "04:A2", "kirby", last_seen_at="2026-01-05T00:00:00.000Z")
    add_tag(db, 3, "04:A3", "", last_seen_at="2026-01-01T00:00:00.000Z")
    add_tag(
        db, 4, "04:A4", "https://example.com", last_seen_at="2026-01-04T00:00:00.000Z"
    )
    add_tag(
        db,
        5,
        "04:A5",
        "boop/mario",
        first_slug="old",
        first_device_id="hall",
        first_seen_at="2025-12-01T00:00:00.000Z",
        last_seen_at="2026-01-02T00:00:00.000Z",
    )
    return client


# Permissions


@pytest.mark.parametrize("path", ["/api/tags", "/api/tags/1"])
def test_requires_login(client, path):
    assert client.get(path).status_code == 401


@pytest.mark.parametrize("path", ["/api/tags", "/api/tags/1"])
def test_requires_mappings_edit(client, path):
    r = client.get(path, headers=member_headers(client, "device.view"))
    assert r.status_code == 403
    assert r.json()["code"] == "forbidden"


def test_mappings_edit_is_enough(tagged):
    r = tagged.get("/api/tags", headers=member_headers(tagged, "mappings.edit"))
    assert _ids(r) == [1, 2, 3, 4, 5]


# Shape and matching


def test_a_tag_carries_its_sightings_and_mapping(tagged):
    r = tagged.get("/api/tags/5", headers=owner_headers(tagged))
    assert r.status_code == 200, r.text
    assert r.json() == {
        "id": 5,
        "uid": "04:A5",
        "first_seen_at": "2025-12-01T00:00:00.000Z",
        "first_seen_device_id": "hall",
        "first_slug": "old",
        "last_seen_at": "2026-01-02T00:00:00.000Z",
        "last_seen_device_id": "box",
        "last_slug": "boop/mario",
        "rewritten": True,
        "slug_valid": True,
        "mapping": {"id": 2, "name": "Mario"},
    }


def test_case_and_whitespace_in_the_slug_still_match(tagged):
    tag = tagged.get("/api/tags/1", headers=owner_headers(tagged)).json()
    assert tag["last_slug"] == "  Zelda\n"
    assert tag["slug_valid"] is True
    assert tag["rewritten"] is False
    assert tag["mapping"] == {"id": 1, "name": "Zelda"}


@pytest.mark.parametrize(
    ("tag_id", "valid"), [(2, True), (3, False), (4, False)], ids=str
)
def test_unmapped_tags_say_whether_they_could_be_set_up(tagged, tag_id, valid):
    tag = tagged.get(f"/api/tags/{tag_id}", headers=owner_headers(tagged)).json()
    assert set(tag) == TAG_FIELDS
    assert tag["mapping"] is None
    assert tag["slug_valid"] is valid


def test_unknown_tag_is_not_found(tagged):
    r = tagged.get("/api/tags/99", headers=owner_headers(tagged))
    assert r.status_code == 404
    assert r.json()["code"] == "not_found"


def test_a_deleted_box_still_shows_as_its_id(tagged):
    add_device(tagged.db_path, "gone", deleted=True)
    add_tag(tagged.db_path, 6, "04:A6", "zelda", device_id="gone")
    tag = tagged.get("/api/tags/6", headers=owner_headers(tagged)).json()
    assert tag["last_seen_device_id"] == "gone"


# Filter and paging


@pytest.mark.parametrize(
    ("mapped", "expected"), [("true", [1, 5]), ("false", [2, 3, 4])]
)
def test_mapped_filter(tagged, mapped, expected):
    r = tagged.get(f"/api/tags?mapped={mapped}", headers=owner_headers(tagged))
    assert _ids(r) == expected
    assert r.json()["total"] == len(expected)


def test_paging_counts_every_match(tagged):
    r = tagged.get("/api/tags?limit=2&offset=1", headers=owner_headers(tagged))
    assert _ids(r) == [2, 3]
    assert r.json()["total"] == 5


# Sorting


@pytest.mark.parametrize(
    ("sort", "asc"),
    [
        ("id", [1, 2, 3, 4, 5]),
        ("last_seen_at", [3, 5, 1, 4, 2]),
        # Lowercased; the empty slug sorts first, then the leading spaces.
        ("last_slug", [3, 1, 5, 4, 2]),
    ],
)
@pytest.mark.parametrize("order", ["asc", "desc"])
def test_sorting(tagged, sort, asc, order):
    r = tagged.get(
        f"/api/tags?sort={sort}&order={order}", headers=owner_headers(tagged)
    )
    assert _ids(r) == (asc if order == "asc" else asc[::-1])


def test_ties_break_by_id_in_the_same_direction(tagged):
    headers = owner_headers(tagged)
    asc = tagged.get("/api/tags?sort=first_seen_at", headers=headers)
    desc = tagged.get("/api/tags?sort=first_seen_at&order=desc", headers=headers)
    # Tag 5 was first seen earlier; the rest tie.
    assert _ids(asc) == [5, 1, 2, 3, 4]
    assert _ids(desc) == [4, 3, 2, 1, 5]


def test_unknown_sort_is_rejected(tagged):
    r = tagged.get("/api/tags?sort=uid", headers=owner_headers(tagged))
    assert r.status_code == 422
