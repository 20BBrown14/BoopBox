"""/api/mixes: who sees and changes which mix, boxes the caller can't see, and
owner changes."""

import pytest

from tests.conftest import (
    MEMBER_ID,
    T,
    add_device,
    add_mix,
    add_source,
    add_user,
    grant_device,
    member_headers,
    owner_headers,
    query,
)

KID, SAM = MEMBER_ID, 3
KID_PRIVATE, KID_PUBLIC, SAM_PRIVATE, SAM_PUBLIC, OWNER_PRIVATE = 1, 2, 3, 4, 5


def _assert_error(r, status, code, field=None):
    assert r.status_code == status, r.text
    assert r.json()["code"] == code
    assert r.json().get("field") == field


def _ids(r) -> list[int]:
    assert r.status_code == 200, r.text
    return [m["id"] for m in r.json()["items"]]


def _mixes(db_path):
    add_mix(db_path, KID_PRIVATE, "kid-private", owner_id=KID)
    add_mix(db_path, KID_PUBLIC, "kid-public", owner_id=KID, public=True)
    add_mix(db_path, SAM_PRIVATE, "sam-private", owner_id=SAM)
    add_mix(db_path, SAM_PUBLIC, "sam-public", owner_id=SAM, public=True)
    add_mix(db_path, OWNER_PRIVATE, "owner-private")


@pytest.fixture
def kid(client):
    """Kid's headers holding the given permissions, with the five mixes."""

    def make(*permissions):
        headers = member_headers(client, *permissions)
        add_user(client.db_path, SAM, "Sam")
        _mixes(client.db_path)
        return headers

    return make


@pytest.fixture
def owner(client):
    add_user(client.db_path, KID, "Kid")
    add_user(client.db_path, SAM, "Sam")
    _mixes(client.db_path)
    return owner_headers(client)


def _get(client, headers, mix_id):
    return client.get(f"/api/mixes/{mix_id}", headers=headers)


def _body(detail, **overrides):
    body = {
        "expected_updated_at": detail["updated_at"],
        "name": detail["name"],
        "public": detail["public"],
        "play_order": detail["play_order"],
        "play_type": detail["play_type"],
        "all_devices": detail["all_devices"],
        "device_ids": detail["device_ids"],
        "entries": [],
    }
    return {**body, **overrides}


def _save(client, headers, mix_id, **overrides):
    detail = _get(client, owner_headers(client), mix_id).json()
    return client.put(
        f"/api/mixes/{mix_id}", json=_body(detail, **overrides), headers=headers
    )


def _writes(client, headers, mix_id):
    """Save, check and delete, in that order."""
    return [
        _save(client, headers, mix_id),
        client.post(f"/api/mixes/{mix_id}/check", headers=headers),
        client.delete(f"/api/mixes/{mix_id}", headers=headers),
    ]


# Seeing


def test_seeing_needs_no_permission(client, kid):
    headers = kid()
    seen = {i: _get(client, headers, i).status_code for i in range(1, 6)}
    assert seen == {1: 200, 2: 200, 3: 404, 4: 200, 5: 404}


def test_the_server_owner_sees_every_mix(client, owner):
    assert {_get(client, owner, i).status_code for i in range(1, 6)} == {200}


def test_detail_names_the_owner(client, kid):
    body = _get(client, kid(), SAM_PUBLIC).json()
    assert (body["owner"], body["public"]) == ({"id": SAM, "display_name": "Sam"}, True)


@pytest.mark.parametrize(
    ("permissions", "mix_id", "can_edit"),
    [
        (("mixes.edit",), KID_PRIVATE, True),
        ((), KID_PRIVATE, False),
        (("mixes.edit",), SAM_PUBLIC, False),
    ],
)
def test_can_edit(client, kid, permissions, mix_id, can_edit):
    assert _get(client, kid(*permissions), mix_id).json()["can_edit"] is can_edit


def test_the_server_owner_can_edit_anyones_mix(client, owner):
    assert _get(client, owner, SAM_PRIVATE).json()["can_edit"] is True


# Listing


@pytest.mark.parametrize(
    ("params", "expected"),
    [
        ({}, [KID_PRIVATE, KID_PUBLIC]),
        ({"show": "mine"}, [KID_PRIVATE, KID_PUBLIC]),
        ({"show": "shared"}, [SAM_PUBLIC]),
    ],
)
def test_list_for_a_user(client, kid, params, expected):
    r = client.get("/api/mixes", params=params, headers=kid())
    assert _ids(r) == expected
    assert r.json()["total"] == len(expected)


def test_show_all_is_the_server_owners(client, kid):
    r = client.get("/api/mixes", params={"show": "all"}, headers=kid("mixes.edit"))
    _assert_error(r, 403, "forbidden")


@pytest.mark.parametrize(
    ("show", "expected"),
    [("mine", [OWNER_PRIVATE]), ("shared", [KID_PUBLIC, SAM_PUBLIC])],
)
def test_list_for_the_server_owner(client, owner, show, expected):
    assert _ids(client.get("/api/mixes", params={"show": show}, headers=owner)) == (
        expected
    )


def test_show_all(client, owner):
    r = client.get("/api/mixes", params={"show": "all"}, headers=owner)
    assert _ids(r) == [1, 2, 3, 4, 5]


def test_sort_by_owner(client, owner):
    params = {"show": "all", "sort": "owner"}
    r = client.get("/api/mixes", params=params, headers=owner)
    assert _ids(r) == [KID_PRIVATE, KID_PUBLIC, OWNER_PRIVATE, SAM_PRIVATE, SAM_PUBLIC]


def test_show_is_checked(client, owner):
    r = client.get("/api/mixes", params={"show": "everyone"}, headers=owner)
    _assert_error(r, 422, "invalid_request", "show")


# Changing


def test_owner_with_mixes_edit_may_change_their_mix(client, kid):
    statuses = [r.status_code for r in _writes(client, kid("mixes.edit"), 1)]
    assert statuses == [200, 200, 204]


def test_owner_without_mixes_edit_may_not(client, kid):
    for r in _writes(client, kid(), KID_PRIVATE):
        _assert_error(r, 403, "forbidden")


def test_another_users_public_mix_is_read_only(client, kid):
    for r in _writes(client, kid("mixes.edit"), SAM_PUBLIC):
        _assert_error(r, 403, "forbidden")


def test_another_users_private_mix_is_not_found(client, kid):
    for r in _writes(client, kid("mixes.edit"), SAM_PRIVATE):
        _assert_error(r, 404, "not_found")


def test_the_server_owner_may_change_anyones_mix(client, owner):
    assert [r.status_code for r in _writes(client, owner, SAM_PRIVATE)] == [
        200,
        200,
        204,
    ]


def test_save_sets_public(client, kid):
    headers = kid("mixes.edit")
    r = _save(client, headers, KID_PRIVATE, public=True)
    assert r.status_code == 200, r.text
    assert r.json()["public"] is True
    assert _ids(
        client.get(
            "/api/mixes", params={"show": "shared"}, headers=owner_headers(client)
        )
    ) == [
        KID_PRIVATE,
        KID_PUBLIC,
        SAM_PUBLIC,
    ]


def test_public_is_required(client, kid):
    headers = kid("mixes.edit")
    body = _body(_get(client, headers, KID_PRIVATE).json())
    del body["public"]
    r = client.put(f"/api/mixes/{KID_PRIVATE}", json=body, headers=headers)
    _assert_error(r, 422, "invalid_request", "public")


class _WriteTagMqtt:
    def __init__(self) -> None:
        self.sent: list[tuple[str, str]] = []

    async def send_write_tag(self, device_id, slug):
        self.sent.append((device_id, slug))


def test_write_tag_works_on_a_public_mix(client, kid):
    headers = kid("device.control")
    client.app.state.mqtt = mqtt = _WriteTagMqtt()
    add_device(client.db_path, "box-a")
    for mix_id, status in ((SAM_PUBLIC, 202), (SAM_PRIVATE, 404)):
        r = client.post(
            f"/api/mixes/{mix_id}/write-tag",
            json={"device_id": "box-a"},
            headers=headers,
        )
        assert r.status_code == status, r.text
    assert mqtt.sent == [("box-a", "sam-public")]


# Boxes the caller can't see


@pytest.fixture
def boxes(client, kid):
    """Kid sees box-a and box-c. Their private mix lists box-a and box-b."""
    headers = kid("mixes.edit")
    add_source(client.db_path, 1)
    for box in ("box-a", "box-b", "box-c"):
        add_device(client.db_path, box)
    grant_device(client.db_path, KID, "box-a")
    grant_device(client.db_path, KID, "box-c")
    add_mix(
        client.db_path,
        6,
        "kid-boxes",
        owner_id=KID,
        all_devices=False,
        devices=("box-a", "box-b"),
    )
    return headers


def _box_rows(client, mix_id=6):
    rows = query(
        client.db_path,
        "SELECT device_id FROM mix_devices WHERE mix_id = ? ORDER BY device_id",
        (mix_id,),
    )
    return [row[0] for row in rows]


def test_hidden_boxes_are_counted_not_listed(client, boxes):
    body = _get(client, boxes, 6).json()
    assert (body["device_ids"], body["hidden_device_count"]) == (["box-a"], 1)
    assert body["device_count"] == 1
    items = client.get("/api/mixes", headers=boxes).json()["items"]
    assert {m["id"]: m["device_count"] for m in items}[6] == 1


def test_global_view_sees_every_box(client, kid):
    headers = kid("device.view")
    add_device(client.db_path, "box-a")
    add_mix(client.db_path, 6, "x", owner_id=KID, all_devices=False, devices=("box-a",))
    body = _get(client, headers, 6).json()
    assert (body["device_ids"], body["hidden_device_count"]) == (["box-a"], 0)


def test_save_keeps_hidden_boxes(client, boxes):
    detail = _get(client, boxes, 6).json()
    r = client.put(
        "/api/mixes/6", json=_body(detail, device_ids=["box-c"]), headers=boxes
    )
    assert r.status_code == 200, r.text
    assert (r.json()["device_ids"], r.json()["hidden_device_count"]) == (["box-c"], 1)
    assert _box_rows(client) == ["box-b", "box-c"]


def test_a_hidden_box_is_not_a_box(client, boxes):
    detail = _get(client, boxes, 6).json()
    r = client.put(
        "/api/mixes/6", json=_body(detail, device_ids=["box-a", "box-b"]), headers=boxes
    )
    _assert_error(r, 422, "invalid_request", "device_ids.1")
    assert r.json()["message"] == "is not a box"


def test_delete_is_refused_while_hidden_boxes_listen(client, boxes):
    _assert_error(client.delete("/api/mixes/6", headers=boxes), 409, "mix_in_use")
    assert _box_rows(client) == ["box-a", "box-b"]


def test_delete_works_once_the_hidden_boxes_are_gone(client, boxes):
    owner = owner_headers(client)
    assert _save(client, owner, 6, device_ids=["box-a"]).status_code == 200
    assert client.delete("/api/mixes/6", headers=boxes).status_code == 204


def test_an_all_boxes_mix_can_be_deleted(client, boxes):
    owner = owner_headers(client)
    assert _save(client, owner, 6, all_devices=True).status_code == 200
    assert client.delete("/api/mixes/6", headers=boxes).status_code == 204


def test_the_server_owner_may_delete_it(client, boxes):
    r = client.delete("/api/mixes/6", headers=owner_headers(client))
    assert r.status_code == 204, r.text


# Changing the owner


def _set_owner(client, headers, mix_id, user_id):
    return client.put(
        f"/api/mixes/{mix_id}/owner", json={"user_id": user_id}, headers=headers
    )


def test_set_owner(client, owner):
    r = _set_owner(client, owner, KID_PRIVATE, SAM)

    assert r.status_code == 200, r.text
    assert r.json()["owner"] == {"id": SAM, "display_name": "Sam"}
    assert query(
        client.db_path,
        "SELECT owner_id, public, updated_by FROM mixes WHERE id = ?",
        (KID_PRIVATE,),
    ) == [(SAM, 0, 1)]
    assert r.json()["updated_at"] != T


def test_set_owner_to_the_same_owner_changes_nothing(client, owner):
    r = _set_owner(client, owner, KID_PRIVATE, KID)
    assert r.status_code == 200, r.text
    assert r.json()["updated_at"] == T


def test_set_owner_is_the_server_owners(client, kid):
    headers = kid("mixes.edit", "users.manage")
    _assert_error(_set_owner(client, headers, KID_PRIVATE, SAM), 403, "forbidden")


def test_set_owner_of_an_unknown_mix(client, owner):
    _assert_error(_set_owner(client, owner, 99, SAM), 404, "not_found")


@pytest.mark.parametrize("user_id", [99, 6, 7])
def test_set_owner_needs_an_active_user(client, owner, user_id):
    add_user(client.db_path, 6, "Gone", deleted=True)
    add_user(client.db_path, 7, "Off", disabled=True)
    r = _set_owner(client, owner, KID_PRIVATE, user_id)
    _assert_error(r, 422, "invalid_request", "user_id")


def test_deleting_a_user_hands_their_mixes_to_the_server_owner(client, owner):
    r = client.delete(f"/api/users/{SAM}", headers=owner)

    assert r.status_code == 204, r.text
    assert query(
        client.db_path, "SELECT id, owner_id, public FROM mixes ORDER BY id"
    ) == [
        (KID_PRIVATE, KID, 0),
        (KID_PUBLIC, KID, 1),
        (SAM_PRIVATE, 1, 0),
        (SAM_PUBLIC, 1, 1),
        (OWNER_PRIVATE, 1, 0),
    ]
