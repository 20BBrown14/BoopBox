"""/api/mappings/{id}: save, delete, check and write-tag."""

import dataclasses
import random
import sqlite3

import pytest

from app.db import mappings
from app.errors import ErrorCode
from app.mqtt import MqttNotConnected
from app.playback import resolve
from app.sources import FakeSource, SourceType, register_source_type
from app.sources.fake import FakeTree, _default_tree
from tests.conftest import (
    MEMBER_ID,
    T,
    add_device,
    add_entry,
    add_mapping,
    add_source,
    member_headers,
    owner_headers,
    query,
    run_sql,
)

CHECKED = "2026-11-20T08:00:00.000Z"


def _assert_error(r, status, code, field=None):
    assert r.status_code == status, r.text
    assert r.json()["code"] == code
    assert r.json().get("field") == field


@pytest.fixture
def owner(client):
    add_source(client.db_path, 1)
    add_source(client.db_path, 2)
    add_device(client.db_path, "box-a")
    add_device(client.db_path, "box-b")
    add_mapping(client.db_path, 1, "zelda", all_devices=False, devices=("box-a",))
    add_entry(client.db_path, 10, 1, 1, "track-1", position=0, title="One")
    add_entry(client.db_path, 11, 1, 1, "track-2", position=1)
    return owner_headers(client)


def _get(client, headers, mapping_id=1):
    r = client.get(f"/api/mappings/{mapping_id}", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def _body(detail, **overrides):
    body = {
        "expected_updated_at": detail["updated_at"],
        "name": detail["name"],
        "play_order": detail["play_order"],
        "play_type": detail["play_type"],
        "all_devices": detail["all_devices"],
        "device_ids": detail["device_ids"],
        "entries": [
            {"id": e["id"], "item": e["item"], "kind": e["kind"], "title": e["title"]}
            for e in detail["entries"]
        ],
    }
    return {**body, **overrides}


def _put(client, headers, body, mapping_id=1):
    return client.put(f"/api/mappings/{mapping_id}", json=body, headers=headers)


# Permissions


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("put", "/api/mappings/1"),
        ("delete", "/api/mappings/1"),
        ("post", "/api/mappings/1/check"),
        ("post", "/api/mappings/1/write-tag"),
    ],
)
def test_requires_login(client, method, path):
    assert client.request(method.upper(), path).status_code == 401


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("put", "/api/mappings/1", None),
        ("delete", "/api/mappings/1", None),
        ("post", "/api/mappings/1/check", None),
        ("post", "/api/mappings/1/write-tag", {"device_id": "box-a"}),
    ],
)
def test_sources_manage_and_device_control_are_not_enough(client, method, path, body):
    add_mapping(client.db_path, 1, "zelda")
    add_device(client.db_path, "box-a")
    headers = member_headers(client, "sources.manage", "device.control")
    if method == "put":
        body = _body(_get(client, owner_headers(client)))
    r = client.request(method.upper(), path, json=body, headers=headers)
    _assert_error(r, 403, "forbidden")


# Save


def test_round_trip_is_a_no_op(client, owner):
    detail = _get(client, owner)

    r = _put(client, owner, _body(detail))

    assert r.status_code == 200, r.text
    assert r.json() == detail


def test_save_applies_the_draft(client, owner):
    detail = _get(client, owner)
    kept = _body(detail)["entries"]
    body = _body(
        detail,
        name=" Zelda Songs ",
        play_order="sequential",
        play_type="all_repeat",
        device_ids=["box-b", "box-a"],
        entries=[
            {
                "source_id": 2,
                "item": "album-1",
                "kind": "collection",
                "title": " Album ",
            },
            kept[1],
        ],
    )

    r = _put(client, owner, body)

    assert r.status_code == 200, r.text
    saved = r.json()
    assert saved["updated_at"] != detail["updated_at"]
    assert (saved["name"], saved["play_order"], saved["play_type"]) == (
        "Zelda Songs",
        "sequential",
        "all_repeat",
    )
    assert saved["device_ids"] == ["box-a", "box-b"]
    assert [(e["source_id"], e["item"], e["title"]) for e in saved["entries"]] == [
        (2, "album-1", "Album"),
        (1, "track-2", None),
    ]
    assert saved["entries"][1]["id"] == 11
    assert query(
        client.db_path,
        "SELECT updated_by FROM mappings WHERE id = 1",
    ) == [(1,)]


def test_stale_save_is_a_conflict(client, owner):
    body = _body(_get(client, owner), name="New", expected_updated_at=CHECKED)
    _assert_error(_put(client, owner, body), 409, "conflict")
    assert _get(client, owner)["name"] == "zelda"


def test_save_of_unknown_mapping(client, owner):
    body = _body(_get(client, owner))
    _assert_error(_put(client, owner, body, mapping_id=9), 404, "not_found")


def test_mappings_edit_may_save(client, owner):
    headers = member_headers(client, "mappings.edit")
    r = _put(client, headers, _body(_get(client, owner), name="Member"))
    assert r.status_code == 200, r.text
    assert query(client.db_path, "SELECT updated_by FROM mappings") == [(MEMBER_ID,)]


def _entry(**fields):
    return {"source_id": 1, "item": "track-3", "kind": "item", **fields}


@pytest.mark.parametrize(
    ("entries", "field"),
    [
        ([_entry(item="")], "entries.0.item"),
        ([_entry(item="x" * 257)], "entries.0.item"),
        ([_entry(item="a\x01b")], "entries.0.item"),
        ([_entry(item="a\nb")], "entries.0.item"),
        ([_entry(), _entry(item="t", title="x" * 257)], "entries.1.title"),
        ([_entry(title="a\nb")], "entries.0.title"),
        ([_entry(kind="album")], "entries.0.kind"),
        ([_entry(source_id=None)], "entries.0.source_id"),
        ([_entry(source_id=99)], "entries.0.source_id"),
        ([_entry(), _entry()], "entries.1.item"),
        ([_entry(id=99, source_id=None)], "entries.0.id"),
        ([_entry(id=10, source_id=2, item="track-1")], "entries.0.source_id"),
        ([_entry(item=str(n)) for n in range(1000)], "entries"),
    ],
)
def test_entry_problems_name_the_entry(client, owner, entries, field):
    body = _body(_get(client, owner), entries=entries)
    _assert_error(_put(client, owner, body), 422, "invalid_request", field)


def test_longest_item_and_title_are_fine(client, owner):
    entry = _entry(item="x" * 256, title="y" * 256)
    r = _put(client, owner, _body(_get(client, owner), entries=[entry]))
    assert r.status_code == 200, r.text


def test_blank_title_is_stored_as_null(client, owner):
    r = _put(client, owner, _body(_get(client, owner), entries=[_entry(title="  ")]))
    assert r.json()["entries"][0]["title"] is None


def test_item_is_kept_as_sent(client, owner):
    r = _put(client, owner, _body(_get(client, owner), entries=[_entry(item=" A ")]))
    assert r.json()["entries"][0]["item"] == " A "


@pytest.mark.parametrize(
    ("overrides", "field"),
    [
        ({"name": " "}, "name"),
        ({"play_order": "shuffle"}, "play_order"),
        ({"play_type": "loop"}, "play_type"),
        ({"device_ids": ["box-a", "nope"]}, "device_ids.1"),
    ],
)
def test_mapping_problems(client, owner, overrides, field):
    body = _body(_get(client, owner), **overrides)
    _assert_error(_put(client, owner, body), 422, "invalid_request", field)


def test_expected_updated_at_is_required(client, owner):
    body = _body(_get(client, owner))
    del body["expected_updated_at"]
    _assert_error(
        _put(client, owner, body), 422, "invalid_request", "expected_updated_at"
    )


# Delete


def test_delete(client, owner):
    run_sql(
        client.db_path,
        "INSERT INTO playback_progress (mapping_id, device_id, queue, position, "
        "created_at, last_played_at) VALUES (1, 'box-a', '[]', 0, ?, ?)",
        (T, T),
    )
    run_sql(
        client.db_path,
        "INSERT INTO boops (id, received_at, device_id, slug, outcome, mapping_id, "
        "entry_id, source_id, item) VALUES (1, ?, 'box-a', 'zelda', 'played', 1, 10, "
        "1, 'track-1')",
        (T,),
    )

    r = client.delete("/api/mappings/1", headers=owner)

    assert r.status_code == 204, r.text
    assert r.content == b""
    for table in (
        "mappings",
        "mapping_entries",
        "mapping_devices",
        "playback_progress",
    ):
        assert query(client.db_path, f"SELECT count(*) FROM {table}") == [(0,)]
    assert query(
        client.db_path, "SELECT mapping_id, entry_id, slug, item FROM boops"
    ) == [(None, None, "zelda", "track-1")]
    _assert_error(client.get("/api/mappings/1", headers=owner), 404, "not_found")


def test_deleted_slug_is_free_again(client, owner):
    client.delete("/api/mappings/1", headers=owner)
    r = client.post(
        "/api/mappings", json={"name": "Again", "slug": "zelda"}, headers=owner
    )
    assert r.status_code == 201, r.text


def test_delete_unknown_mapping(client, owner):
    _assert_error(client.delete("/api/mappings/9", headers=owner), 404, "not_found")


async def test_deleted_slug_resolves_as_unknown_tag(services, env):
    add_source(env.db_path, 1)
    add_device(env.db_path, "box-a")
    add_mapping(env.db_path, 1, "zelda")
    add_entry(env.db_path, 10, 1, 1, "fake-item")
    rng = random.Random(0)
    found = await resolve(
        services.db, services.sources, "box-a", "zelda", rng=rng, idle_days=3
    )
    assert found.outcome != "unknown_tag"

    async with services.db.write() as conn:
        assert await mappings.hard_delete(conn, 1) is True

    gone = await resolve(
        services.db, services.sources, "box-a", "zelda", rng=rng, idle_days=3
    )
    assert gone.outcome == "unknown_tag"


# Check


def _register(name, source):
    register_source_type(SourceType(name=name, build=lambda *_: source))


@pytest.fixture
def checked(client):
    """Source 1 answers from the fake tree, source 2 is down, source 3 is
    disabled and source 4 deleted."""
    _register("down", FakeSource(fail_with=ErrorCode.source_unavailable))
    add_source(client.db_path, 1)
    add_source(client.db_path, 2, type="down")
    add_source(client.db_path, 3, enabled=False)
    add_source(client.db_path, 4, deleted=True)
    add_mapping(client.db_path, 1, "zelda")
    rows = [
        (10, 1, "track-1", "Old title", "unknown"),
        (11, 1, "gone", "Gone", "ok"),
        (12, 1, "album-1", None, "missing"),
        (13, 2, "track-2", "Down", "ok"),
        (14, 3, "track-3", "Disabled", "ok"),
        (15, 4, "track-4", "Deleted", "missing"),
    ]
    for position, (entry_id, source_id, item, title, status) in enumerate(rows):
        add_entry(
            client.db_path,
            entry_id,
            1,
            source_id,
            item,
            position=position,
            title=title,
            status=status,
        )
    run_sql(
        client.db_path, "UPDATE mapping_entries SET status_checked_at = ?", (CHECKED,)
    )
    return owner_headers(client)


def _entry_state(client):
    rows = query(
        client.db_path,
        "SELECT id, title, status, status_checked_at, updated_at FROM mapping_entries "
        "ORDER BY id",
    )
    return {row[0]: row[1:] for row in rows}


def test_check_marks_entries(client, checked):
    r = client.post("/api/mappings/1/check", headers=checked)

    assert r.status_code == 200, r.text
    state = _entry_state(client)
    now = state[10][2]
    assert now != CHECKED
    assert state == {
        10: ("Track 1", "ok", now, T),
        11: ("Gone", "missing", now, T),
        12: ("Album One", "ok", now, T),
        13: ("Down", "ok", CHECKED, T),
        14: ("Disabled", "ok", CHECKED, T),
        15: ("Deleted", "missing", CHECKED, T),
    }
    assert query(client.db_path, "SELECT updated_at FROM mappings") == [(T,)]
    body = r.json()
    assert [(e["id"], e["status"]) for e in body["entries"]] == [
        (10, "ok"),
        (11, "missing"),
        (12, "ok"),
        (13, "ok"),
        (14, "ok"),
        (15, "missing"),
    ]
    assert body["updated_at"] == T


def test_check_cleans_source_titles(client):
    track = _default_tree().nodes["track-1"]
    long_title = "Line\nBreak " + "x" * 300
    nodes = {
        "odd": dataclasses.replace(track, id="odd", title=long_title),
        "blank": dataclasses.replace(track, id="blank", title=" \n "),
    }
    _register("odd", FakeSource(tree=FakeTree(nodes=nodes, roots=())))
    add_source(client.db_path, 1, type="odd")
    add_mapping(client.db_path, 1, "zelda")
    add_entry(client.db_path, 10, 1, 1, "odd", position=0)
    add_entry(client.db_path, 11, 1, 1, "blank", position=1, title="Kept")

    r = client.post("/api/mappings/1/check", headers=owner_headers(client))

    assert r.status_code == 200, r.text
    titles = [e["title"] for e in r.json()["entries"]]
    assert titles[0] == ("Line Break " + "x" * 300)[:256]
    assert titles[1] == "Kept"


class _EditingSource(FakeSource):
    """Edits an entry during the lookup. The edit needs the write lock, so it
    also proves no transaction is open while the source is called."""

    def __init__(self, db_path):
        super().__init__()
        self.db_path = db_path

    async def lookup(self, items):
        conn = sqlite3.connect(self.db_path, timeout=0)
        try:
            with conn:
                conn.execute(
                    "UPDATE mapping_entries SET item = 'track-5' WHERE id = 11"
                )
        finally:
            conn.close()
        return await super().lookup(items)


def test_check_calls_sources_outside_transactions(client):
    _register("editing", _EditingSource(client.db_path))
    add_source(client.db_path, 1, type="editing")
    add_mapping(client.db_path, 1, "zelda")
    add_entry(client.db_path, 10, 1, 1, "track-1", position=0)
    add_entry(client.db_path, 11, 1, 1, "gone", position=1, status="ok")

    r = client.post("/api/mappings/1/check", headers=owner_headers(client))

    assert r.status_code == 200, r.text
    statuses = {e["id"]: (e["item"], e["status"]) for e in r.json()["entries"]}
    assert statuses == {10: ("track-1", "ok"), 11: ("track-5", "ok")}
    assert query(
        client.db_path, "SELECT status_checked_at FROM mapping_entries WHERE id = 11"
    ) == [(None,)]


def test_check_unknown_mapping(client):
    headers = owner_headers(client)
    _assert_error(
        client.post("/api/mappings/9/check", headers=headers), 404, "not_found"
    )


def test_check_of_an_empty_mapping(client):
    add_mapping(client.db_path, 1, "empty")
    r = client.post("/api/mappings/1/check", headers=owner_headers(client))
    assert r.status_code == 200, r.text
    assert r.json()["entries"] == []


# Write to tag


class _StubMqtt:
    def __init__(self, connected=True):
        self.connected = connected
        self.sent: list[tuple[str, str]] = []

    async def send_write_tag(self, device_id, slug):
        if not self.connected:
            raise MqttNotConnected("mqtt client not connected")
        self.sent.append((device_id, slug))


@pytest.fixture
def mqtt(client):
    stub = _StubMqtt()
    client.app.state.mqtt = stub
    add_mapping(client.db_path, 1, "boop/zelda")
    add_device(client.db_path, "box-a")
    add_device(client.db_path, "box-b")
    add_device(client.db_path, "box-revoked", revoked=True)
    add_device(client.db_path, "box-gone", deleted=True)
    return stub


def _write(client, headers, device_id="box-a", mapping_id=1):
    return client.post(
        f"/api/mappings/{mapping_id}/write-tag",
        json={"device_id": device_id},
        headers=headers,
    )


def _grant_device(client, device_id, permission="device.control"):
    run_sql(
        client.db_path,
        "INSERT INTO user_device_permissions (user_id, device_id, permission_id, "
        "granted_at) VALUES (?, ?, ?, ?)",
        (MEMBER_ID, device_id, permission, T),
    )


def test_write_tag_sends_the_slug(client, mqtt):
    r = _write(client, owner_headers(client))
    assert r.status_code == 202, r.text
    assert r.content == b""
    assert mqtt.sent == [("box-a", "boop/zelda")]


def test_write_tag_with_global_control(client, mqtt):
    headers = member_headers(client, "mappings.edit", "device.control")
    assert _write(client, headers).status_code == 202
    assert mqtt.sent == [("box-a", "boop/zelda")]


def test_write_tag_with_control_of_that_box(client, mqtt):
    headers = member_headers(client, "mappings.edit")
    _grant_device(client, "box-a")
    assert _write(client, headers).status_code == 202
    _assert_error(_write(client, headers, device_id="box-b"), 403, "forbidden")
    assert mqtt.sent == [("box-a", "boop/zelda")]


def test_write_tag_needs_control_not_view(client, mqtt):
    headers = member_headers(client, "mappings.edit")
    _grant_device(client, "box-a", "device.view")
    _assert_error(_write(client, headers), 403, "forbidden")
    assert mqtt.sent == []


def test_unknown_box_is_forbidden_without_global_control(client, mqtt):
    headers = member_headers(client, "mappings.edit")
    _grant_device(client, "box-a")
    _assert_error(_write(client, headers, device_id="nope"), 403, "forbidden")


@pytest.mark.parametrize("device_id", ["nope", "box-revoked", "box-gone", "all"])
def test_write_tag_needs_a_usable_box(client, mqtt, device_id):
    r = _write(client, owner_headers(client), device_id=device_id)
    _assert_error(r, 422, "invalid_request", "device_id")
    assert mqtt.sent == []


def test_write_tag_unknown_mapping(client, mqtt):
    _assert_error(_write(client, owner_headers(client), mapping_id=9), 404, "not_found")


def test_write_tag_without_a_broker(client, mqtt):
    mqtt.connected = False
    _assert_error(_write(client, owner_headers(client)), 503, "mqtt_unavailable")
