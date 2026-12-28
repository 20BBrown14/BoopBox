"""POST /api/devices/{device_id}/commands."""

import pytest

from app.commands import REGISTRY
from app.protocol import PROTOCOL_VERSION
from tests.conftest import (
    MEMBER_ID,
    StubMqtt,
    T,
    add_device,
    member_headers,
    owner_headers,
    run_sql,
)

CONTROLS = ["resume", "pause", "stop", "volume_up", "volume_down"]


@pytest.fixture
def mqtt(client):
    stub = StubMqtt()
    client.app.state.mqtt = stub
    for device_id in ("kitchen", "bedroom"):
        add_device(client.db_path, device_id)
        stub.report(device_id, online=True, commands=CONTROLS)
    add_device(client.db_path, "attic", revoked=True)
    add_device(client.db_path, "gone", deleted=True)
    return stub


def _send(client, headers, name="pause", device_id="kitchen", **body):
    return client.post(
        f"/api/devices/{device_id}/commands",
        json={"name": name, **body},
        headers=headers,
    )


def _assert_error(response, status, code, field=None):
    assert response.status_code == status, response.text
    body = response.json()
    assert body["code"] == code
    assert body.get("field") == field


def _grant_device(client, device_id, permission="device.control"):
    run_sql(
        client.db_path,
        "INSERT INTO user_device_permissions (user_id, device_id, permission_id, "
        "granted_at) VALUES (?, ?, ?, ?)",
        (MEMBER_ID, device_id, permission, T),
    )


def test_registry_holds_the_controls():
    assert list(REGISTRY) == CONTROLS
    assert {command.permission for command in REGISTRY.values()} == {"device.control"}


@pytest.mark.parametrize("name", CONTROLS)
def test_sends_the_command(client, mqtt, name):
    r = _send(client, owner_headers(client), name)
    assert r.status_code == 202, r.text
    assert r.content == b""
    assert mqtt.sent == [("kitchen", {"v": PROTOCOL_VERSION, "cmd": name})]


def test_args_default_to_empty(client, mqtt):
    assert _send(client, owner_headers(client), args={}).status_code == 202
    assert len(mqtt.sent) == 1


@pytest.mark.parametrize("name", ["nope", "write_tag", "flash", "get_version", ""])
def test_unknown_command(client, mqtt, name):
    _assert_error(
        _send(client, owner_headers(client), name), 422, "invalid_request", "name"
    )
    assert mqtt.sent == []


def test_global_control(client, mqtt):
    headers = member_headers(client, "device.control")
    assert _send(client, headers).status_code == 202


def test_control_of_that_box(client, mqtt):
    headers = member_headers(client)
    _grant_device(client, "kitchen", "device.view")
    _grant_device(client, "kitchen")
    assert _send(client, headers).status_code == 202
    _assert_error(_send(client, headers, device_id="bedroom"), 403, "forbidden")
    assert mqtt.sent == [("kitchen", {"v": PROTOCOL_VERSION, "cmd": "pause"})]


@pytest.mark.parametrize("permission", ["device.view", "device.manage"])
def test_other_box_permissions_are_not_enough(client, mqtt, permission):
    headers = member_headers(client)
    _grant_device(client, "kitchen", "device.view")
    if permission != "device.view":
        _grant_device(client, "kitchen", permission)
    _assert_error(_send(client, headers), 403, "forbidden")
    assert mqtt.sent == []


@pytest.mark.parametrize(
    "permission", ["device.view", "device.manage", "devices.manage"]
)
def test_other_global_permissions_are_not_enough(client, mqtt, permission):
    _assert_error(_send(client, member_headers(client, permission)), 403, "forbidden")


@pytest.mark.parametrize("device_id", ["missing", "gone", "attic"])
def test_forbidden_before_existence(client, mqtt, device_id):
    headers = member_headers(client)
    _grant_device(client, "kitchen", "device.view")
    _grant_device(client, "kitchen")
    _assert_error(_send(client, headers, device_id=device_id), 403, "forbidden")


@pytest.mark.parametrize("device_id", ["missing", "gone"])
def test_unknown_or_deleted_box(client, mqtt, device_id):
    for headers in (owner_headers(client), member_headers(client, "device.control")):
        r = _send(client, headers, device_id=device_id)
        _assert_error(r, 404, "not_found")
    assert mqtt.sent == []


def test_revoked_box(client, mqtt):
    r = _send(client, owner_headers(client), device_id="attic")
    _assert_error(r, 422, "invalid_request", "device_id")


def test_unexpected_args(client, mqtt):
    r = _send(client, owner_headers(client), args={"step": 2})
    _assert_error(r, 422, "invalid_request", "args")
    assert mqtt.sent == []


def test_args_are_checked_before_the_status(client, mqtt):
    mqtt.statuses.forget("kitchen")
    r = _send(client, owner_headers(client), args={"step": 2})
    _assert_error(r, 422, "invalid_request", "args")


def test_no_status_counts_as_offline(client, mqtt):
    mqtt.statuses.forget("kitchen")
    _assert_error(_send(client, owner_headers(client)), 409, "device_offline")
    assert mqtt.sent == []


def test_offline_box(client, mqtt):
    mqtt.report("kitchen", online=False)
    _assert_error(_send(client, owner_headers(client)), 409, "device_offline")
    assert mqtt.sent == []


def test_command_the_box_doesnt_list(client, mqtt):
    mqtt.report("kitchen", online=True, commands=["resume"])
    _assert_error(_send(client, owner_headers(client)), 409, "command_unsupported")
    assert mqtt.sent == []


def test_status_without_commands(client, mqtt):
    mqtt.report("kitchen", online=True)
    _assert_error(_send(client, owner_headers(client)), 409, "command_unsupported")


def test_without_a_broker(client, mqtt):
    mqtt.connected = False
    _assert_error(_send(client, owner_headers(client)), 503, "mqtt_unavailable")
