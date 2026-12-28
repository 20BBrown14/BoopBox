"""app/db/mixes.py save(): the whole-mix diff."""

import dataclasses

import pytest

from app.db import mixes
from app.db.mixes import EntryDraft, MixDraft
from tests.conftest import (
    T,
    add_device,
    add_entry,
    add_mix,
    add_source,
    add_user,
    grant_device,
    query,
    run_sql,
)

ADMIN = 2
NOW = "2026-12-01T21:20:00.000Z"
CHECKED = "2026-11-20T08:00:00.000Z"
LIVE, DISABLED, GONE = 1, 2, 3


@pytest.fixture
def db_path(env, services):
    db = env.db_path
    add_user(db, ADMIN, "Admin")
    add_source(db, LIVE)
    add_source(db, DISABLED, enabled=False)
    add_source(db, GONE, deleted=True)
    for box in ("box-a", "box-b", "box-c"):
        add_device(db, box)
    add_device(db, "box-revoked", revoked=True)
    add_device(db, "box-gone", deleted=True)
    add_mix(db, 1, "zelda", all_devices=False, devices=("box-a", "box-b"))
    add_entry(db, 10, 1, LIVE, "a", position=0, title="A", status="ok")
    add_entry(db, 11, 1, LIVE, "b", position=1, title="B", status="ok")
    add_entry(db, 12, 1, DISABLED, "c", position=2, status="missing")
    add_entry(db, 9, 1, LIVE, "old", deleted=True)
    run_sql(db, "UPDATE mix_entries SET status_checked_at = ?", (CHECKED,))
    _progress(db, 1, "box-a")
    _progress(db, 1, "box-b")
    return db


def _progress(db_path, mix_id, device_id):
    run_sql(
        db_path,
        "INSERT INTO playback_progress (mix_id, device_id, queue, position, "
        "created_at, last_played_at) VALUES (?, ?, '[]', 0, ?, ?)",
        (mix_id, device_id, T, T),
    )


def _progress_boxes(db_path, mix_id=1) -> list[str]:
    rows = query(
        db_path,
        "SELECT device_id FROM playback_progress WHERE mix_id = ? ORDER BY device_id",
        (mix_id,),
    )
    return [row[0] for row in rows]


def _mix_row(db_path, mix_id=1):
    return query(
        db_path,
        "SELECT name, play_order, play_type, all_devices, updated_at, updated_by "
        "FROM mixes WHERE id = ?",
        (mix_id,),
    )[0]


def _entry_rows(db_path, mix_id=1):
    return query(
        db_path,
        "SELECT id, source_id, item, kind, title, position, status, "
        "status_checked_at, updated_at, deleted_at FROM mix_entries "
        "WHERE mix_id = ? ORDER BY id",
        (mix_id,),
    )


def _box_rows(db_path, mix_id=1) -> list[str]:
    rows = query(
        db_path,
        "SELECT device_id FROM mix_devices WHERE mix_id = ? ORDER BY device_id",
        (mix_id,),
    )
    return [row[0] for row in rows]


async def _detail(services, mix_id=1, viewer=None):
    async with services.db.read() as conn:
        return await mixes.get_detail(conn, mix_id, viewer)


def _kept(detail) -> list[EntryDraft]:
    return [
        EntryDraft(item=e.item, kind=e.kind, title=e.title, id=e.id)
        for e in detail.entries
    ]


def _draft(detail, **overrides) -> MixDraft:
    base = {
        "expected_updated_at": detail.updated_at,
        "name": detail.name,
        "public": detail.public,
        "play_order": detail.play_order,
        "play_type": detail.play_type,
        "all_devices": detail.all_devices,
        "device_ids": detail.device_ids,
        "entries": tuple(_kept(detail)),
    }
    for key in ("device_ids", "entries"):
        if key in overrides:
            overrides[key] = tuple(overrides[key])
    return MixDraft(**{**base, **overrides})


async def _save(services, draft, mix_id=1, viewer=None) -> bool:
    async with services.db.write() as conn:
        return await mixes.save(conn, mix_id, draft, ADMIN, NOW, viewer=viewer)


async def _save_with(services, mix_id=1, viewer=None, **overrides) -> bool:
    detail = await _detail(services, mix_id, viewer)
    return await _save(services, _draft(detail, **overrides), mix_id, viewer)


def _new(item, source_id=LIVE, kind="item", title=None) -> EntryDraft:
    return EntryDraft(item=item, kind=kind, title=title, source_id=source_id)


# No-op and the mix itself


async def test_round_trip_is_a_no_op(services, db_path):
    entries_before = _entry_rows(db_path)

    assert await _save_with(services) is False

    assert _mix_row(db_path) == ("zelda", "random", "one", 0, T, None)
    assert _entry_rows(db_path) == entries_before
    assert _box_rows(db_path) == ["box-a", "box-b"]
    assert _progress_boxes(db_path) == ["box-a", "box-b"]


async def test_name_change_bumps_the_mix_only(services, db_path):
    entries_before = _entry_rows(db_path)

    assert await _save_with(services, name="Zelda Songs") is True

    assert _mix_row(db_path) == ("Zelda Songs", "random", "one", 0, NOW, ADMIN)
    assert _entry_rows(db_path) == entries_before
    assert _progress_boxes(db_path) == ["box-a", "box-b"]


async def test_public_change_bumps_the_mix_and_keeps_progress(services, db_path):
    assert await _save_with(services, public=True) is True

    assert query(db_path, "SELECT public FROM mixes WHERE id = 1") == [(1,)]
    assert _mix_row(db_path)[4:] == (NOW, ADMIN)
    assert _progress_boxes(db_path) == ["box-a", "box-b"]


@pytest.mark.parametrize(
    "change", [{"play_order": "sequential"}, {"play_type": "all_repeat"}]
)
async def test_play_settings_drop_all_progress(services, db_path, change):
    assert await _save_with(services, **change) is True
    row = _mix_row(db_path)
    assert (row[1], row[2]) == (
        change.get("play_order", "random"),
        change.get("play_type", "one"),
    )
    assert _progress_boxes(db_path) == []


async def test_stale(services, db_path):
    detail = await _detail(services)
    draft = _draft(detail, name="New", expected_updated_at=NOW)

    with pytest.raises(mixes.Stale):
        await _save(services, draft)

    assert _mix_row(db_path)[0] == "zelda"


async def test_missing_mix(services, db_path):
    draft = _draft(await _detail(services))
    with pytest.raises(mixes.MixMissing):
        await _save(services, draft, mix_id=99)


async def test_missing_is_checked_before_stale(services, db_path):
    draft = _draft(await _detail(services), expected_updated_at=NOW)
    with pytest.raises(mixes.MixMissing):
        await _save(services, draft, mix_id=99)


# Entries


async def test_title_change_keeps_status_and_progress(services, db_path):
    detail = await _detail(services)
    entries = _kept(detail)
    entries[0] = dataclasses.replace(entries[0], title="Song A")

    assert await _save_with(services, entries=entries) is True

    row = _entry_rows(db_path)[1]
    assert row == (10, LIVE, "a", "item", "Song A", 0, "ok", CHECKED, NOW, None)
    assert _entry_rows(db_path)[2][-2] == T
    assert _mix_row(db_path)[4:] == (NOW, ADMIN)
    assert _progress_boxes(db_path) == ["box-a", "box-b"]


@pytest.mark.parametrize(
    "change",
    [{"item": "a2"}, {"kind": "collection"}, {"item": "a2", "kind": "collection"}],
)
async def test_item_or_kind_change_resets_status(services, db_path, change):
    detail = await _detail(services)
    entries = _kept(detail)
    entries[0] = dataclasses.replace(entries[0], **change)

    assert await _save_with(services, entries=entries) is True

    row = _entry_rows(db_path)[1]
    assert row == (
        10,
        LIVE,
        change.get("item", "a"),
        change.get("kind", "item"),
        "A",
        0,
        "unknown",
        None,
        NOW,
        None,
    )
    assert _progress_boxes(db_path) == []


async def test_reorder_rewrites_positions(services, db_path):
    run_sql(db_path, "UPDATE mix_entries SET position = position * 10")
    detail = await _detail(services)
    a, b, c = _kept(detail)

    assert await _save_with(services, entries=[c, a, b]) is True

    rows = {row[0]: row for row in _entry_rows(db_path)}
    assert [(rows[i][5], rows[i][6]) for i in (12, 10, 11)] == [
        (0, "missing"),
        (1, "ok"),
        (2, "ok"),
    ]
    assert all(rows[i][8] == NOW for i in (10, 11, 12))
    assert _progress_boxes(db_path) == []


async def test_position_rewrite_alone_keeps_progress(services, db_path):
    run_sql(db_path, "UPDATE mix_entries SET position = position * 10")

    assert await _save_with(services) is True

    assert [row[5] for row in _entry_rows(db_path)[1:]] == [0, 1, 2]
    assert _progress_boxes(db_path) == ["box-a", "box-b"]


async def test_dropped_entries_are_soft_deleted(services, db_path):
    detail = await _detail(services)
    a, _, c = _kept(detail)

    assert await _save_with(services, entries=[a, c]) is True

    assert query(
        db_path,
        "SELECT deleted_at, deleted_by FROM mix_entries WHERE id = 11",
    ) == [(NOW, ADMIN)]
    assert query(
        db_path,
        "SELECT id, position FROM mix_entries WHERE deleted_at IS NULL ORDER BY id",
    ) == [(10, 0), (12, 1)]
    assert query(db_path, "SELECT deleted_at FROM mix_entries WHERE id = 9") == [(T,)]
    assert _progress_boxes(db_path) == []


async def test_empty_list_drops_every_entry(services, db_path):
    assert await _save_with(services, entries=[]) is True
    assert query(
        db_path, "SELECT count(*) FROM mix_entries WHERE deleted_at IS NULL"
    ) == [(0,)]


async def test_new_entries_are_inserted_in_place(services, db_path):
    detail = await _detail(services)
    a, b, c = _kept(detail)
    new = _new("d", source_id=DISABLED, kind="collection", title="D")

    assert await _save_with(services, entries=[a, new, b, c]) is True

    rows = query(
        db_path,
        "SELECT id, source_id, item, kind, title, position, status, created_at, "
        "created_by, updated_by FROM mix_entries WHERE item = 'd'",
    )
    (row,) = rows
    assert row[1:] == (
        DISABLED,
        "d",
        "collection",
        "D",
        1,
        "unknown",
        NOW,
        ADMIN,
        ADMIN,
    )
    assert row[0] not in (9, 10, 11, 12)
    assert query(
        db_path,
        "SELECT id, position FROM mix_entries WHERE id IN (11, 12) ORDER BY id",
    ) == [(11, 2), (12, 3)]
    assert _progress_boxes(db_path) == []


async def test_kept_entry_may_repeat_its_own_source(services, db_path):
    detail = await _detail(services)
    entries = _kept(detail)
    entries[2] = dataclasses.replace(entries[2], source_id=DISABLED)
    assert await _save_with(services, entries=entries) is False


async def test_swapping_items_between_entries(services, db_path):
    detail = await _detail(services)
    a, b, c = _kept(detail)
    swapped = [dataclasses.replace(a, item="b"), dataclasses.replace(b, item="a"), c]

    assert await _save_with(services, entries=swapped) is True

    assert query(
        db_path, "SELECT id, item FROM mix_entries WHERE id IN (10, 11) ORDER BY id"
    ) == [(10, "b"), (11, "a")]


async def test_item_chain_between_entries(services, db_path):
    detail = await _detail(services)
    a, b, c = _kept(detail)
    chain = [dataclasses.replace(a, item="b"), dataclasses.replace(b, item="z"), c]

    assert await _save_with(services, entries=chain) is True

    assert query(
        db_path, "SELECT id, item FROM mix_entries WHERE id IN (10, 11) ORDER BY id"
    ) == [(10, "b"), (11, "z")]


async def test_removed_item_can_be_added_back_in_one_save(services, db_path):
    detail = await _detail(services)
    _, b, c = _kept(detail)

    assert await _save_with(services, entries=[_new("a"), b, c]) is True

    rows = query(
        db_path,
        "SELECT id, deleted_at FROM mix_entries WHERE item = 'a' ORDER BY id",
    )
    assert rows[0] == (10, NOW)
    assert rows[1][0] not in (9, 10, 11, 12)
    assert rows[1][1] is None


async def test_item_freed_by_an_edit_can_be_added(services, db_path):
    detail = await _detail(services)
    a, b, c = _kept(detail)

    entries = [_new("a"), dataclasses.replace(a, item="a2"), b, c]
    assert await _save_with(services, entries=entries) is True

    assert query(
        db_path,
        "SELECT item FROM mix_entries WHERE deleted_at IS NULL ORDER BY position",
    ) == [("a",), ("a2",), ("b",), ("c",)]


async def test_same_item_on_another_source_is_fine(services, db_path):
    detail = await _detail(services)
    entries = [*_kept(detail), _new("a", source_id=DISABLED)]
    assert await _save_with(services, entries=entries) is True


# Entry problems


async def _problem(services, entries, **overrides) -> mixes.EntryProblem:
    detail = await _detail(services)
    with pytest.raises(mixes.EntryProblem) as caught:
        await _save(services, _draft(detail, entries=entries, **overrides))
    return caught.value


def _where(problem) -> tuple:
    return (problem.index, problem.field, problem.message)


@pytest.mark.parametrize("entry_id", [9, 99, 20])
async def test_unknown_entry_id(services, db_path, entry_id):
    add_mix(db_path, 2, "other")
    add_entry(db_path, 20, 2, LIVE, "x")
    detail = await _detail(services)
    entries = [
        *_kept(detail),
        EntryDraft(item="x", kind="item", title=None, id=entry_id),
    ]

    problem = await _problem(services, entries)

    assert _where(problem) == (3, "id", "is not an entry of this mix")


async def test_entry_listed_twice(services, db_path):
    detail = await _detail(services)
    a, b, c = _kept(detail)
    problem = await _problem(services, [a, b, dataclasses.replace(a, item="a3"), c])
    assert _where(problem) == (2, "id", "is listed twice")


async def test_kept_entry_cannot_change_source(services, db_path):
    detail = await _detail(services)
    a, b, c = _kept(detail)
    problem = await _problem(
        services, [a, dataclasses.replace(b, source_id=DISABLED), c]
    )
    assert _where(problem) == (1, "source_id", "can't be changed")


@pytest.mark.parametrize(
    "source_id, message",
    [(None, "is required"), (GONE, "is not a source"), (77, "is not a source")],
)
async def test_new_entry_source(services, db_path, source_id, message):
    detail = await _detail(services)
    entries = [*_kept(detail), _new("x", source_id=source_id)]
    problem = await _problem(services, entries)
    assert _where(problem) == (3, "source_id", message)


async def test_duplicate_pair_is_reported_on_the_later_entry(services, db_path):
    detail = await _detail(services)
    a, b, c = _kept(detail)

    assert _where(await _problem(services, [a, _new("a"), b, c])) == (
        1,
        "item",
        "is already in this mix",
    )
    assert _where(await _problem(services, [_new("q"), a, _new("q")])) == (
        2,
        "item",
        "is already in this mix",
    )
    assert _where(
        await _problem(services, [a, dataclasses.replace(b, item="a"), c])
    ) == (1, "item", "is already in this mix")


async def test_a_problem_writes_nothing(services, db_path):
    entries_before = _entry_rows(db_path)
    detail = await _detail(services)
    a, b, c = _kept(detail)

    await _problem(
        services, [_new("new"), c, a, _new("x", source_id=GONE)], name="Changed"
    )

    assert _mix_row(db_path)[0] == "zelda"
    assert _entry_rows(db_path) == entries_before
    assert _progress_boxes(db_path) == ["box-a", "box-b"]


async def test_stale_is_checked_before_entries(services, db_path):
    detail = await _detail(services)
    draft = _draft(detail, expected_updated_at=NOW, entries=[_new("x", source_id=GONE)])
    with pytest.raises(mixes.Stale):
        await _save(services, draft)


async def test_entry_problems_come_before_device_problems(services, db_path):
    detail = await _detail(services)
    draft = _draft(detail, entries=[_new("x", source_id=GONE)], device_ids=["nope"])
    with pytest.raises(mixes.EntryProblem):
        await _save(services, draft)


# Boxes


@pytest.mark.parametrize(
    "device_ids, index", [(["box-a", "nope"], 1), (["box-gone"], 0)]
)
async def test_device_problem(services, db_path, device_ids, index):
    draft = _draft(await _detail(services), device_ids=device_ids)

    with pytest.raises(mixes.DeviceProblem) as caught:
        await _save(services, draft)

    assert (caught.value.index, caught.value.message) == (index, "is not a box")
    assert _box_rows(db_path) == ["box-a", "box-b"]


async def test_adding_boxes(services, db_path):
    device_ids = ["box-a", "box-b", "box-revoked", "box-c", "box-c"]

    assert await _save_with(services, device_ids=device_ids) is True

    assert _box_rows(db_path) == ["box-a", "box-b", "box-c", "box-revoked"]
    assert query(
        db_path,
        "SELECT created_at, created_by FROM mix_devices WHERE device_id = 'box-c'",
    ) == [(NOW, ADMIN)]
    assert _mix_row(db_path)[4:] == (NOW, ADMIN)
    assert _progress_boxes(db_path) == ["box-a", "box-b"]


async def test_removing_a_box_drops_its_progress(services, db_path):
    entries_before = _entry_rows(db_path)

    assert await _save_with(services, device_ids=["box-a"]) is True

    assert _box_rows(db_path) == ["box-a"]
    assert _progress_boxes(db_path) == ["box-a"]
    assert _entry_rows(db_path) == entries_before


async def test_emptying_the_box_list_drops_all_progress(services, db_path):
    assert await _save_with(services, device_ids=[]) is True

    assert _box_rows(db_path) == []
    assert _progress_boxes(db_path) == []


async def test_turning_all_devices_off_drops_unlisted_progress(services, db_path):
    add_mix(db_path, 2, "all", devices=("box-a",))
    for box in ("box-a", "box-b", "box-c"):
        _progress(db_path, 2, box)

    assert await _save_with(services, mix_id=2, all_devices=False) is True

    assert _mix_row(db_path, 2)[3] == 0
    assert _progress_boxes(db_path, 2) == ["box-a"]


async def test_turning_all_devices_on_keeps_progress(services, db_path):
    assert await _save_with(services, all_devices=True, device_ids=[]) is True

    assert _mix_row(db_path)[3] == 1
    assert _box_rows(db_path) == []
    assert _progress_boxes(db_path) == ["box-a", "box-b"]


async def test_list_edits_under_all_devices_keep_progress(services, db_path):
    add_mix(db_path, 2, "all", devices=("box-a",))
    for box in ("box-a", "box-b"):
        _progress(db_path, 2, box)

    assert await _save_with(services, mix_id=2, device_ids=["box-b"]) is True

    assert _box_rows(db_path, 2) == ["box-b"]
    assert _progress_boxes(db_path, 2) == ["box-a", "box-b"]


async def test_rows_for_deleted_boxes_go_quietly(services, db_path):
    run_sql(
        db_path,
        "INSERT INTO mix_devices (mix_id, device_id, created_at) "
        "VALUES (1, 'box-gone', ?)",
        (T,),
    )

    assert await _save_with(services) is False

    assert _box_rows(db_path) == ["box-a", "box-b"]
    assert _mix_row(db_path)[4] == T


# Boxes the editor can't see


@pytest.fixture
def sees_a_and_c(db_path):
    """ADMIN sees box-a and box-c, so box-b on mix 1 is hidden from them."""
    grant_device(db_path, ADMIN, "box-a")
    grant_device(db_path, ADMIN, "box-c")


async def test_detail_splits_visible_and_hidden_boxes(services, sees_a_and_c):
    detail = await _detail(services, viewer=ADMIN)

    assert (detail.device_ids, detail.hidden_device_count) == (("box-a",), 1)
    assert detail.device_count == 1


async def test_hidden_boxes_stay_through_a_round_trip(services, db_path, sees_a_and_c):
    assert await _save_with(services, viewer=ADMIN) is False

    assert _box_rows(db_path) == ["box-a", "box-b"]


async def test_hidden_boxes_stay_when_visible_ones_change(
    services, db_path, sees_a_and_c
):
    assert await _save_with(services, viewer=ADMIN, device_ids=["box-c"]) is True

    assert _box_rows(db_path) == ["box-b", "box-c"]
    assert _progress_boxes(db_path) == ["box-b"]


async def test_hidden_boxes_stay_when_the_list_is_emptied(
    services, db_path, sees_a_and_c
):
    assert await _save_with(services, viewer=ADMIN, device_ids=[]) is True

    assert _box_rows(db_path) == ["box-b"]


async def test_a_box_the_editor_cant_see_is_not_a_box(services, db_path, sees_a_and_c):
    draft = _draft(await _detail(services, viewer=ADMIN), device_ids=["box-b"])

    with pytest.raises(mixes.DeviceProblem) as caught:
        await _save(services, draft, viewer=ADMIN)

    assert (caught.value.index, caught.value.message) == (0, "is not a box")
    assert _box_rows(db_path) == ["box-a", "box-b"]
