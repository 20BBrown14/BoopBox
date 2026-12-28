"""POST /api/mixes/{id}/copy: Copy for someone else's mix, Duplicate for your
own."""

import re

import pytest

from tests.conftest import (
    MEMBER_ID,
    T,
    add_device,
    add_entry,
    add_mix,
    add_source,
    add_user,
    grant_device,
    member_headers,
    owner_headers,
    query,
    run_sql,
)

KID, SAM = MEMBER_ID, 3
CHECKED = "2026-11-20T08:00:00.000Z"


def _assert_error(r, status, code, field=None):
    assert r.status_code == status, r.text
    assert r.json()["code"] == code
    assert r.json().get("field") == field


def _copy(client, headers, mix_id=1):
    return client.post(f"/api/mixes/{mix_id}/copy", headers=headers)


@pytest.fixture
def sams(client):
    """Sam's public mix 1 on box-a and box-b, with entries on a live, a
    disabled and a deleted source, and progress on box-a. Kid sees box-a."""
    db = client.db_path
    headers = member_headers(client, "mixes.edit")
    add_user(db, SAM, "Sam")
    add_source(db, 1)
    add_source(db, 2, enabled=False)
    add_source(db, 3, deleted=True)
    for box in ("box-a", "box-b"):
        add_device(db, box)
    grant_device(db, KID, "box-a")
    add_mix(
        db,
        1,
        "zelda",
        name="Zelda",
        owner_id=SAM,
        public=True,
        all_devices=False,
        play_order="sequential",
        devices=("box-a", "box-b"),
    )
    run_sql(db, "UPDATE mixes SET play_type = 'all' WHERE id = 1")
    add_entry(db, 10, 1, 1, "late", position=5, title="Late", status="ok")
    add_entry(db, 11, 1, 2, "early", position=1, status="missing")
    add_entry(db, 12, 1, 3, "album", kind="collection", position=3, title="Album")
    add_entry(db, 13, 1, 1, "gone", position=0, deleted=True)
    run_sql(
        db,
        "UPDATE mix_entries SET status_checked_at = ? WHERE id = 10",
        (CHECKED,),
    )
    run_sql(
        db,
        "INSERT INTO playback_progress (mix_id, device_id, queue, position, "
        "created_at, last_played_at) VALUES (1, 'box-a', '[]', 0, ?, ?)",
        (T, T),
    )
    return headers


def test_copy(client, sams):
    r = _copy(client, sams)

    assert r.status_code == 201, r.text
    body = r.json()
    assert body["id"] == 2
    assert body["name"] == "Zelda"
    assert re.fullmatch(r"zelda-[a-z0-9]{6}", body["slug"])
    assert body["owner"] == {"id": KID, "display_name": "Member"}
    assert (body["public"], body["can_edit"]) == (False, True)
    assert (body["play_order"], body["play_type"]) == ("sequential", "all")
    assert body["all_devices"] is False
    assert (body["device_ids"], body["hidden_device_count"]) == (["box-a"], 0)
    assert [
        (e["source_id"], e["item"], e["kind"], e["title"], e["status"])
        for e in body["entries"]
    ] == [
        (2, "early", "item", None, "missing"),
        (3, "album", "collection", "Album", "unknown"),
        (1, "late", "item", "Late", "ok"),
    ]
    assert body["entries"][2]["status_checked_at"] == CHECKED
    assert body["created_at"] == body["updated_at"] != T


def test_copy_rows(client, sams):
    new_id = _copy(client, sams).json()["id"]

    assert query(
        client.db_path,
        "SELECT owner_id, public, created_by, updated_by FROM mixes WHERE id = ?",
        (new_id,),
    ) == [(KID, 0, KID, KID)]
    assert query(
        client.db_path,
        "SELECT position, created_by FROM mix_entries WHERE mix_id = ? "
        "ORDER BY position",
        (new_id,),
    ) == [(0, KID), (1, KID), (2, KID)]
    assert query(
        client.db_path,
        "SELECT mix_id FROM playback_progress ORDER BY mix_id",
    ) == [(1,)]


def test_the_original_is_untouched(client, sams):
    before = query(client.db_path, "SELECT * FROM mixes WHERE id = 1")
    _copy(client, sams)
    assert query(client.db_path, "SELECT * FROM mixes WHERE id = 1") == before
    assert query(
        client.db_path,
        "SELECT device_id FROM mix_devices WHERE mix_id = 1 ORDER BY device_id",
    ) == [("box-a",), ("box-b",)]


def test_an_all_boxes_mix_stays_all_boxes(client, sams):
    run_sql(client.db_path, "UPDATE mixes SET all_devices = 1 WHERE id = 1")
    assert _copy(client, sams).json()["all_devices"] is True


def test_the_server_owner_copies_every_box(client, sams):
    body = _copy(client, owner_headers(client)).json()
    assert (body["name"], body["device_ids"]) == ("Zelda", ["box-a", "box-b"])
    assert body["owner"]["id"] == 1


def test_a_copy_can_be_written_to_its_own_tag(client, sams):
    slug = _copy(client, sams).json()["slug"]
    assert query(client.db_path, "SELECT slug FROM mixes ORDER BY id") == [
        ("zelda",),
        (slug,),
    ]


# Duplicate


def test_duplicating_your_own_mix(client, sams):
    add_mix(client.db_path, 2, "mine", name="Bedtime", owner_id=KID)

    body = _copy(client, sams, 2).json()

    assert (body["name"], body["slug"]) == ("Bedtime copy", "bedtime-copy")
    assert body["owner"]["id"] == KID


def test_duplicating_again_gets_a_free_slug(client, sams):
    add_mix(client.db_path, 2, "mine", name="Bedtime", owner_id=KID)
    _copy(client, sams, 2)

    body = _copy(client, sams, 2).json()

    assert body["name"] == "Bedtime copy"
    assert re.fullmatch(r"bedtime-copy-[a-z0-9]{6}", body["slug"])


def test_a_duplicate_name_is_shortened_to_fit(client, sams):
    add_mix(client.db_path, 2, "long", name="x" * 94 + " " + "y" * 5, owner_id=KID)

    name = _copy(client, sams, 2).json()["name"]

    assert name == "x" * 94 + " copy"
    assert len(name) <= 100


def test_the_server_owner_duplicates_their_own(client, sams):
    add_mix(client.db_path, 2, "owned", name="Owned")
    assert _copy(client, owner_headers(client), 2).json()["name"] == "Owned copy"


# Who may copy


def test_copy_needs_mixes_edit(client):
    add_user(client.db_path, SAM, "Sam")
    add_mix(client.db_path, 1, "zelda", owner_id=SAM, public=True)
    headers = member_headers(client)
    _assert_error(_copy(client, headers), 403, "forbidden")
    _assert_error(_copy(client, headers, 99), 403, "forbidden")


def test_a_private_mix_of_someone_else_is_not_found(client, sams):
    run_sql(client.db_path, "UPDATE mixes SET public = 0 WHERE id = 1")
    _assert_error(_copy(client, sams), 404, "not_found")
    assert query(client.db_path, "SELECT count(*) FROM mixes") == [(1,)]


def test_an_unknown_mix_is_not_found(client, sams):
    _assert_error(_copy(client, sams, 99), 404, "not_found")


def test_copy_requires_login(client):
    assert client.post("/api/mixes/1/copy").status_code == 401
