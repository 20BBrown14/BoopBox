"""scripts/mock_box: the messages it builds and how it reads what it receives."""

import asyncio
import json
import random
import re

import pytest

from scripts.mock_box import app, protocol
from scripts.mock_box.protocol import ALL_CMD, Flash, GetVersion, Ignored, Play

TOPICS = protocol.Topics.for_device("boop-mock")
MD5 = "d41d8cd98f00b204e9800998ecf8427e"


class _Console:
    def __init__(self) -> None:
        self.prompts: list[app.Prompt] = []

    def ask(self, prompt: app.Prompt) -> None:
        self.prompts.append(prompt)

    def write(self, text: str) -> None:
        pass


@pytest.fixture
def box(monkeypatch):
    mock = app.MockBox(app.parse_args(["--device-id", "boop-mock"]), _Console())
    mock.published = []
    mock.fetched = []

    async def publish(topic, message):
        mock.published.append((topic, message))

    async def fetch(action):
        mock.fetched.append(action.pos)

    monkeypatch.setattr(mock, "publish", publish)
    monkeypatch.setattr(mock, "fetch", fetch)
    return mock


async def _answer(box, text):
    await box.console.prompts.pop(0).answer(text)
    await asyncio.sleep(0)


async def test_pass_reports_finished_and_plays_the_deferred_item(box):
    first = Play(url="http://s/0", boop_id="a1", slug="boop/x", pos=0)
    await box.play_now(first)
    assert box.console.prompts[0].question == "Send finished for pos 0? [y/N]"
    await _answer(box, "y")
    assert box.published == [
        (TOPICS.finished, {"v": 1, "boop": {"id": "a1", "slug": "boop/x"}, "pos": 0})
    ]
    assert box.current is None

    await box.enqueue(Play(url="http://s/1", boop_id="a1", pos=1, deferred=True))
    assert box.fetched == [0, 1]


async def test_deferred_item_waits_for_the_current_one(box):
    await box.play_now(Play(url="http://s/0", boop_id="a1", slug="boop/x", pos=0))
    await box.enqueue(Play(url="http://s/1", boop_id="a1", slug="boop/x", pos=1))
    assert box.fetched == [0]
    assert [p.pos for p in box.queue] == [1]
    await _answer(box, "n")
    assert box.fetched == [0, 1]
    assert box.published == []


async def test_stop_drops_later_deferred_plays(box):
    await box.play_now(Play(url="http://s/0", boop_id="a1", slug="boop/x", pos=0))
    await box.stop()
    await box.enqueue(Play(url="http://s/1", boop_id="a1", pos=1, deferred=True))
    assert box.fetched == [0]
    assert not box.queue


async def test_new_play_clears_the_queue(box):
    await box.play_now(Play(url="http://s/0", boop_id="a1", slug="boop/x", pos=0))
    await box.enqueue(Play(url="http://s/1", boop_id="a1", pos=1, deferred=True))
    await box.play_now(Play(url="http://s/9", boop_id="b2", slug="boop/y"))
    assert not box.queue
    assert box.pass_boop_id == "b2"


def parse(topic: str, message: object) -> protocol.Action:
    return protocol.parse(TOPICS, topic, json.dumps(message).encode())


def test_topics():
    assert TOPICS.boop == "boopbox/boop-mock/boop"
    assert TOPICS.version == "boopbox/boop-mock/version"
    assert TOPICS.finished == "boopbox/boop-mock/finished"
    assert TOPICS.subscriptions == (
        "boopbox/boop-mock/play",
        "boopbox/boop-mock/error",
        "boopbox/boop-mock/cmd",
        "boopbox/all/cmd",
    )


def test_uid_is_stable_per_slug_and_formatted_like_the_firmware():
    uid = protocol.uid_for("boop/zelda")
    assert re.fullmatch(r"04(-[0-9A-F]{2}){6}", uid)
    assert protocol.uid_for("boop/zelda") == uid
    assert protocol.uid_for("boop/mario") != uid


def test_boop_message():
    boop_id = protocol.new_boop_id(random.Random(1))
    assert re.fullmatch(r"[0-9a-f]{8}", boop_id)
    assert protocol.boop_message("boop/zelda", "04-01", boop_id, 1700) == {
        "v": 1,
        "id": boop_id,
        "slug": "boop/zelda",
        "uid": "04-01",
        "ts": 1700,
    }


def test_version_message():
    assert protocol.version_message("0.3.3", "esp32s3") == {
        "v": 1,
        "firmware": "0.3.3",
        "chip": "esp32s3",
    }


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        ("/firmware/esp32s3/boopbox-0.2.0.bin", "0.2.0"),
        ("/firmware/esp32s3/boopbox-1.10.3-rc1.bin", "1.10.3-rc1"),
        ("/firmware/esp32s3/boopbox.bin", None),
    ],
)
def test_version_from_bin(path, expected):
    assert protocol.version_from_bin(path) == expected


def test_play():
    message = {
        "v": 1,
        "boop": {"id": "a1", "slug": "boop/zelda"},
        "url": "http://server/stream?sig=x",
        "title": "Song",
        "duration": 120,
        "album": None,
        "artist": None,
        "pos": None,
        "deferred": False,
    }
    assert parse(TOPICS.play, message) == Play(
        url="http://server/stream?sig=x",
        boop_id="a1",
        slug="boop/zelda",
        title="Song",
        duration=120,
    )


def test_deferred_play_in_a_pass():
    message = {
        "v": 1,
        "boop": {"id": "a1", "slug": "boop/zelda"},
        "url": "http://s/x",
        "pos": 3,
        "deferred": True,
    }
    play = parse(TOPICS.play, message)
    assert (play.pos, play.deferred) == (3, True)
    assert protocol.finished_message(play) == {
        "v": 1,
        "boop": {"id": "a1", "slug": "boop/zelda"},
        "pos": 3,
    }
    assert protocol.finished_message(play, 7)["pos"] == 7


def test_deferred_play_only_queues_for_the_playing_boop():
    play = Play(url="http://s/x", boop_id="a1", deferred=True)
    assert protocol.deferred_mismatch(play, "a1") is None
    assert "playing 'b2'" in protocol.deferred_mismatch(play, "b2")
    assert "after stop" in protocol.deferred_mismatch(play, None)


def test_play_with_bad_metadata_keeps_the_url():
    message = {
        "v": 1,
        "boop": None,
        "url": "http://s/x",
        "title": 3,
        "duration": "x",
        "pos": "1",
        "deferred": "yes",
    }
    assert parse(TOPICS.play, message) == Play(url="http://s/x")


def test_play_without_url_is_ignored():
    assert parse(TOPICS.play, {"v": 1, "boop": None}) == Ignored("play without url")


def test_error_is_ignored_with_its_code():
    message = {"v": 1, "boop": None, "code": "unknown_tag", "message": "x"}
    assert parse(TOPICS.error, message) == Ignored("boop error code='unknown_tag'")


@pytest.mark.parametrize("topic", [TOPICS.cmd, ALL_CMD])
def test_get_version_from_either_topic(topic):
    assert parse(topic, {"v": 1, "cmd": "get_version"}) == GetVersion()


def test_flash():
    message = {"v": 1, "cmd": "flash", "url": "/firmware/a.bin", "md5": MD5.upper()}
    assert parse(TOPICS.cmd, message) == Flash(url="/firmware/a.bin", md5=MD5)


@pytest.mark.parametrize(
    "message",
    [
        {"v": 1, "cmd": "flash", "url": "http://evil/a.bin", "md5": MD5},
        {"v": 1, "cmd": "flash", "url": "/firmware/a.bin", "md5": "abc"},
        {"v": 1, "cmd": "flash", "url": "/firmware/a.bin"},
    ],
)
def test_malformed_flash_is_ignored(message):
    assert parse(TOPICS.cmd, message) == Ignored("malformed flash")


def test_flash_on_the_broadcast_topic_is_ignored():
    message = {"v": 1, "cmd": "flash", "url": "/firmware/a.bin", "md5": MD5}
    assert isinstance(parse(ALL_CMD, message), Ignored)


def test_write_tag_is_ignored():
    message = {"v": 1, "cmd": "write_tag", "slug": "boop/zelda"}
    assert parse(TOPICS.cmd, message) == Ignored(
        "write_tag isn't supported by the mock"
    )


@pytest.mark.parametrize(
    ("payload", "reason"),
    [
        (b"not json", "payload isn't JSON"),
        (b"\xff", "payload isn't JSON"),
        (b"[1]", "payload isn't a JSON object"),
        (b'{"cmd": "get_version"}', "unsupported v=None"),
        (b'{"v": 2, "cmd": "get_version"}', "unsupported v=2"),
        (b'{"v": true, "cmd": "get_version"}', "unsupported v=True"),
    ],
)
def test_unreadable_messages_are_ignored(payload, reason):
    assert protocol.parse(TOPICS, TOPICS.cmd, payload) == Ignored(reason)


def test_unknown_cmd_is_ignored():
    assert parse(TOPICS.cmd, {"v": 1, "cmd": "reboot"}) == Ignored(
        "unknown cmd 'reboot'"
    )
