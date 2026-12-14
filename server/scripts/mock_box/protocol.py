"""The box side of the MQTT contract in docs/mqtt.md: building what a box
publishes and turning what it receives into an action."""

import hashlib
import json
import random
import re
from dataclasses import dataclass

PROTOCOL_VERSION = 1
ALL_CMD = "boopbox/all/cmd"
# The cmd names the box acts on beyond get_version, flash and write_tag. The
# status lists them so the server knows what it can send.
COMMANDS = ("resume", "pause", "stop", "volume_up", "volume_down")

_MD5 = re.compile(r"[0-9a-fA-F]{32}")
_BIN_VERSION = re.compile(r"-(\d+\.\d+\.\d+[0-9A-Za-z.+-]*)\.bin$")


@dataclass(frozen=True)
class Topics:
    boop: str
    version: str
    finished: str
    status: str
    play: str
    error: str
    cmd: str

    @classmethod
    def for_device(cls, device_id: str) -> "Topics":
        base = f"boopbox/{device_id}"
        return cls(
            boop=f"{base}/boop",
            version=f"{base}/version",
            finished=f"{base}/finished",
            status=f"{base}/status",
            play=f"{base}/play",
            error=f"{base}/error",
            cmd=f"{base}/cmd",
        )

    @property
    def subscriptions(self) -> tuple[str, ...]:
        return (self.play, self.error, self.cmd, ALL_CMD)


@dataclass(frozen=True)
class Play:
    url: str
    boop_id: str | None = None
    slug: str | None = None
    title: str | None = None
    duration: int | None = None
    pos: int | None = None
    deferred: bool = False


@dataclass(frozen=True)
class GetVersion:
    pass


@dataclass(frozen=True)
class Flash:
    url: str
    md5: str


@dataclass(frozen=True)
class Ignored:
    reason: str


@dataclass(frozen=True)
class Control:
    name: str


Action = Play | GetVersion | Flash | Control | Ignored


def uid_for(slug: str) -> str:
    """A 7-byte NTAG-style UID (NXP prefix 04), formatted like the firmware's.
    Derived from the slug so repeat boops land on the same tag row."""
    digest = hashlib.sha256(slug.encode()).digest()[:6]
    return "-".join(f"{byte:02X}" for byte in (0x04, *digest))


def new_boop_id(rng: random.Random | None = None) -> str:
    return f"{(rng or random).getrandbits(32):08x}"


def boop_message(slug: str, uid: str, boop_id: str, ts: int) -> dict:
    return {"v": PROTOCOL_VERSION, "id": boop_id, "slug": slug, "uid": uid, "ts": ts}


def version_message(firmware: str, chip: str) -> dict:
    return {"v": PROTOCOL_VERSION, "firmware": firmware, "chip": chip}


def finished_message(play: Play, pos: int | None = None) -> dict:
    return {
        "v": PROTOCOL_VERSION,
        "boop": {"id": play.boop_id, "slug": play.slug},
        "pos": play.pos if pos is None else pos,
    }


def status_message(
    *,
    player: str,
    volume: float,
    slug: str | None,
    pos: int | None,
    battery: int | None,
    rssi: int | None,
    uptime: int,
) -> dict:
    return {
        "v": PROTOCOL_VERSION,
        "online": True,
        "player": player,
        "volume": volume,
        "muted": volume <= 0.001,
        "slug": slug,
        "pos": pos,
        "battery": battery,
        "rssi": rssi,
        "uptime": uptime,
        "commands": list(COMMANDS),
    }


def offline_message() -> dict:
    """The last will, and what the box publishes when it disconnects cleanly."""
    return {"v": PROTOCOL_VERSION, "online": False}


def version_from_bin(path: str) -> str | None:
    """`/firmware/esp32s3/boopbox-0.2.0.bin` -> `0.2.0`."""
    match = _BIN_VERSION.search(path)
    return match.group(1) if match else None


def deferred_mismatch(play: Play, pass_boop_id: str | None) -> str | None:
    """Why the box drops a deferred play, or None if it queues it. Only plays
    from the boop that started what's playing are kept, and none after stop."""
    if pass_boop_id is None:
        return "deferred play after stop or before any play"
    if play.boop_id != pass_boop_id:
        return f"deferred play for boop {play.boop_id!r}, playing {pass_boop_id!r}"
    return None


def parse(topics: Topics, topic: str, payload: bytes) -> Action:
    try:
        message = json.loads(payload)
    except ValueError:
        return Ignored("payload isn't JSON")
    if not isinstance(message, dict):
        return Ignored("payload isn't a JSON object")
    v = message.get("v")
    if type(v) is not int or v != PROTOCOL_VERSION:
        return Ignored(f"unsupported v={v!r}")

    if topic == topics.play:
        return _play(message)
    if topic == topics.error:
        return Ignored(f"boop error code={message.get('code')!r}")
    if topic == topics.cmd:
        return _cmd(message, broadcast=False)
    if topic == ALL_CMD:
        return _cmd(message, broadcast=True)
    return Ignored("unexpected topic")


def _play(message: dict) -> Action:
    url = message.get("url")
    if not isinstance(url, str) or not url:
        return Ignored("play without url")
    boop = message.get("boop")
    boop = boop if isinstance(boop, dict) else {}
    boop_id, slug = boop.get("id"), boop.get("slug")
    title = message.get("title")
    duration = message.get("duration")
    pos = message.get("pos")
    return Play(
        url=url,
        boop_id=boop_id if isinstance(boop_id, str) else None,
        slug=slug if isinstance(slug, str) else None,
        title=title if isinstance(title, str) else None,
        duration=duration if type(duration) is int else None,
        pos=pos if type(pos) is int else None,
        deferred=message.get("deferred") is True,
    )


def _cmd(message: dict, *, broadcast: bool) -> Action:
    cmd = message.get("cmd")
    if cmd == "get_version":
        return GetVersion()
    if broadcast:
        return Ignored(f"cmd {cmd!r} isn't accepted on the broadcast topic")
    if cmd == "flash":
        url = message.get("url")
        md5 = message.get("md5")
        if (
            not isinstance(url, str)
            or not url.startswith("/firmware/")
            or not isinstance(md5, str)
            or not _MD5.fullmatch(md5)
        ):
            return Ignored("malformed flash")
        return Flash(url=url, md5=md5.lower())
    if cmd == "write_tag":
        return Ignored("write_tag isn't supported by the mock")
    if cmd in COMMANDS:
        return Control(cmd)
    return Ignored(f"unknown cmd {cmd!r}")
