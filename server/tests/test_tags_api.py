"""/api/tags: list and detail."""

import pytest

from app.permissions import CATALOG
from tests.conftest import (
    add_device,
    add_mix,
    add_tag,
    add_user,
    member_headers,
    owner_headers,
    run_sql,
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
    "mix",
}


def _ids(r) -> list[int]:
    assert r.status_code == 200, r.text
    return [tag["id"] for tag in r.json()["items"]]


@pytest.fixture
def tagged(client):
    """Tags 1-5: with a mix (messy case and whitespace), without one, empty,
    not a BoopBox slug, and rewritten onto a mix."""
    db = client.db_path
    add_device(db, "box")
    add_device(db, "hall")
    add_mix(db, 1, "zelda", name="Zelda")
    add_mix(db, 2, "boop/mario", name="Mario")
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
def test_is_the_server_owners(client, path):
    headers = member_headers(client, *CATALOG)
    r = client.get(path, headers=headers)
    assert r.status_code == 403
    assert r.json()["code"] == "forbidden"


def test_a_tag_names_another_users_private_mix(tagged):
    add_user(tagged.db_path, 3, "Sam")
    run_sql(tagged.db_path, "UPDATE mixes SET owner_id = 3 WHERE id = 1")
    r = tagged.get("/api/tags/1", headers=owner_headers(tagged))
    assert r.json()["mix"] == {"id": 1, "name": "Zelda"}


# Shape and matching


def test_a_tag_carries_its_sightings_and_mix(tagged):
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
        "mix": {"id": 2, "name": "Mario"},
    }


def test_case_and_whitespace_in_the_slug_still_match(tagged):
    tag = tagged.get("/api/tags/1", headers=owner_headers(tagged)).json()
    assert tag["last_slug"] == "  Zelda\n"
    assert tag["slug_valid"] is True
    assert tag["rewritten"] is False
    assert tag["mix"] == {"id": 1, "name": "Zelda"}


@pytest.mark.parametrize(
    ("tag_id", "valid"), [(2, True), (3, False), (4, False)], ids=str
)
def test_tags_without_a_mix_say_whether_they_could_be_set_up(tagged, tag_id, valid):
    tag = tagged.get(f"/api/tags/{tag_id}", headers=owner_headers(tagged)).json()
    assert set(tag) == TAG_FIELDS
    assert tag["mix"] is None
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
    ("has_mix", "expected"), [("true", [1, 5]), ("false", [2, 3, 4])]
)
def test_has_mix_filter(tagged, has_mix, expected):
    r = tagged.get(f"/api/tags?has_mix={has_mix}", headers=owner_headers(tagged))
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
