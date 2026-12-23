"""Interactive mock BoopBox. It speaks the box side of the MQTT contract and
asks before acting on anything the server sends.

Run from server/:

    BOOPBOX_MOCK_PASSWORD=... /tmp/boopbox-venv/bin/python -m scripts.mock_box

`flash` also needs BOOPBOX_OTA_SECRET. A `play` isn't played: the stream is
downloaded and its timing reported, and the download ending stands in for the
item ending. A deferred play queues behind it. Pausing stops reading the
stream. The status is retained, with the same last will as the firmware.
"""

import argparse
import asyncio
import contextlib
import hashlib
import json
import logging
import os
import shlex
import sys
import threading
import time
from collections import deque
from collections.abc import Awaitable, Callable, Coroutine
from dataclasses import dataclass
from typing import Any

import aiomqtt
import httpx2 as httpx

from . import protocol
from .protocol import Control, Flash, GetVersion, Ignored, Play

log = logging.getLogger("mock_box")

RECONNECT_SECONDS = 3
# Like the firmware: a changed status goes out within a second, and a full one
# every minute regardless.
STATUS_CHECK_SECONDS = 1
STATUS_HEARTBEAT_SECONDS = 60
# ESPHome's speaker media player steps volume by 0.05.
VOLUME_STEP = 0.05

HELP = """Commands:
  boop [slug] [uid]  Send a boop. Slug defaults to the last one, uid to one
                     derived from the slug.
  finish [pos]       Send finished for the last play. Pos defaults to its own.
  version            Send a version report.
  report             Send a status report.
  volume_up, up      Turn the volume up a step, like the box's button.
  volume_down, down  Turn the volume down a step.
  stop               Stop the download and clear the queue.
  status             Show the mock's state.
  help               Show this.
  quit               Exit."""


@dataclass
class Prompt:
    question: str
    answer: Callable[[str], Awaitable[None]]


class Console:
    """Reads stdin on a thread. Log lines are drawn above the current prompt."""

    def __init__(self, loop: asyncio.AbstractEventLoop) -> None:
        self.lines: asyncio.Queue[str | None] = asyncio.Queue()
        self.prompts: deque[Prompt] = deque()
        self.prompt_shown = False
        self._loop = loop
        self._tty = sys.stdout.isatty()
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self) -> None:
        for line in sys.stdin:
            self._loop.call_soon_threadsafe(self.lines.put_nowait, line.rstrip("\n"))
        self._loop.call_soon_threadsafe(self.lines.put_nowait, None)

    @property
    def prompt_text(self) -> str:
        return f"{self.prompts[0].question} " if self.prompts else "mock> "

    def show_prompt(self) -> None:
        sys.stdout.write(self.prompt_text)
        sys.stdout.flush()
        self.prompt_shown = True

    def write(self, text: str) -> None:
        if self.prompt_shown and self._tty:
            sys.stdout.write(f"\r\033[K{text}\n{self.prompt_text}")
        else:
            sys.stdout.write(f"{text}\n")
        sys.stdout.flush()

    def ask(self, prompt: Prompt) -> None:
        self.prompts.append(prompt)
        if len(self.prompts) == 1 and self.prompt_shown and self._tty:
            sys.stdout.write(f"\r\033[K{self.prompt_text}")
            sys.stdout.flush()


class ConsoleHandler(logging.Handler):
    def __init__(self, console: Console) -> None:
        super().__init__()
        self._console = console

    def emit(self, record: logging.LogRecord) -> None:
        try:
            self._console.write(self.format(record))
        except Exception:
            self.handleError(record)


class MockBox:
    def __init__(self, args: argparse.Namespace, console: Console) -> None:
        self.args = args
        self.console = console
        self.topics = protocol.Topics.for_device(args.device_id)
        self.firmware: str = args.firmware
        self.last_slug: str = args.slug
        self.client: aiomqtt.Client | None = None
        self.fetch_task: asyncio.Task | None = None
        self.current: Play | None = None
        self.last_play: Play | None = None
        self.queue: deque[Play] = deque()
        self.pass_boop_id: str | None = None
        self.volume = 0.4
        self.paused = False
        self.unpaused = asyncio.Event()
        self.unpaused.set()
        self.started = time.monotonic()
        self._reported: tuple | None = None
        self._tasks: set[asyncio.Task] = set()

    # ---- MQTT ----

    async def run_mqtt(self) -> None:
        password = os.environ.get("BOOPBOX_MOCK_PASSWORD")
        will = aiomqtt.Will(
            self.topics.status, _json(protocol.offline_message()), retain=True
        )
        while True:
            try:
                async with aiomqtt.Client(
                    hostname=self.args.broker,
                    port=self.args.port,
                    username=self.args.username or self.args.device_id,
                    password=password,
                    identifier=self.args.device_id,
                    will=will,
                ) as client:
                    log.info(
                        "MQTT connected to %s:%s as %s",
                        self.args.broker,
                        self.args.port,
                        self.args.device_id,
                    )
                    for topic in self.topics.subscriptions:
                        await client.subscribe(topic)
                        log.debug("subscribed to %s", topic)
                    self.client = client
                    # The firmware reports its version and status on every connect.
                    await self.publish_version()
                    await self.publish_status()
                    reporter = asyncio.create_task(self._report_status())
                    try:
                        async for message in client.messages:
                            self.on_message(
                                message.topic.value, _payload_bytes(message)
                            )
                    finally:
                        reporter.cancel()
            except aiomqtt.MqttError as err:
                log.warning(
                    "MQTT disconnected: %s. Retrying in %ss", err, RECONNECT_SECONDS
                )
            finally:
                self.client = None
            await asyncio.sleep(RECONNECT_SECONDS)

    async def publish(self, topic: str, message: dict, *, retain: bool = False) -> None:
        text = _json(message)
        if self.client is None:
            log.warning("MQTT not connected, dropping -> %s %s", topic, text)
            return
        try:
            await self.client.publish(topic, text, retain=retain)
        except aiomqtt.MqttError as err:
            log.error("publish failed -> %s %s: %s", topic, text, err)
            return
        log.info("-> %s %s%s", topic, text, " (retained)" if retain else "")

    async def publish_version(self) -> None:
        await self.publish(
            self.topics.version, protocol.version_message(self.firmware, self.args.chip)
        )

    @property
    def player(self) -> str:
        if self.current is None:
            return "idle"
        return "paused" if self.paused else "playing"

    def status(self) -> dict:
        return protocol.status_message(
            player=self.player,
            volume=self.volume,
            slug=self.current.slug if self.current else None,
            pos=self.current.pos if self.current else None,
            battery=self.args.battery,
            rssi=self.args.rssi,
            uptime=int(time.monotonic() - self.started),
        )

    def _changes(self, status: dict) -> tuple:
        return tuple(status[k] for k in ("player", "volume", "slug", "pos"))

    async def publish_status(self) -> None:
        status = self.status()
        self._reported = self._changes(status)
        await self.publish(self.topics.status, status, retain=True)

    async def report_if_changed(self) -> None:
        if self._changes(self.status()) != self._reported:
            await self.publish_status()

    async def publish_offline(self) -> None:
        await self.publish(self.topics.status, protocol.offline_message(), retain=True)

    async def _report_status(self) -> None:
        last_full = time.monotonic()
        while True:
            await asyncio.sleep(STATUS_CHECK_SECONDS)
            if time.monotonic() - last_full >= STATUS_HEARTBEAT_SECONDS:
                last_full = time.monotonic()
                await self.publish_status()
            else:
                await self.report_if_changed()

    def on_message(self, topic: str, payload: bytes) -> None:
        log.info("<- %s %s", topic, payload.decode(errors="replace"))
        action = protocol.parse(self.topics, topic, payload)
        match action:
            case Ignored(reason):
                log.info("   ignored: %s", reason)
            case GetVersion():
                self._ask_yes(
                    f"Reply to get_version with {self.firmware}? [y/N]",
                    self.publish_version,
                )
            case Flash():
                self._ask_yes(f"Flash {action.url}? [y/N]", lambda: self.flash(action))
            case Control(name):
                self._ask_yes(f"Run {name}? [y/N]", lambda: self.control(name))
            case Play(deferred=True):
                reason = protocol.deferred_mismatch(action, self.pass_boop_id)
                if reason:
                    log.info("   ignored: %s", reason)
                else:
                    self._ask_yes(
                        f"Queue {_describe(action)}? [y/N]",
                        lambda: self.enqueue(action),
                    )
            case Play():
                self._ask_yes(
                    f"Download {_describe(action)}? [y/N]",
                    lambda: self.play_now(action),
                )

    def _ask_yes(
        self, question: str, action: Callable[[], Coroutine[Any, Any, None]]
    ) -> None:
        async def answer(text: str) -> None:
            if text.strip().lower() in ("y", "yes"):
                log.info("   accepted")
                self._spawn(action())
            else:
                log.info("   declined")

        self.console.ask(Prompt(question, answer))

    def _spawn(self, coro: Coroutine[Any, Any, None]) -> None:
        task = asyncio.create_task(coro)
        self._tasks.add(task)

        def done(t: asyncio.Task) -> None:
            self._tasks.discard(t)
            if not t.cancelled() and t.exception() is not None:
                log.error("task failed", exc_info=t.exception())

        task.add_done_callback(done)

    # ---- Actions ----

    async def boop(self, args: list[str]) -> None:
        slug = args[0] if args else self.last_slug
        if not slug:
            log.warning("No slug yet. Use boop <slug>")
            return
        uid = args[1] if len(args) > 1 else protocol.uid_for(slug)
        self.last_slug = slug
        # A boop supersedes whatever is playing, like on the box.
        await self.stop_fetch(quiet=True)
        message = protocol.boop_message(
            slug, uid, protocol.new_boop_id(), int(time.time())
        )
        await self.publish(self.topics.boop, message)

    async def play_now(self, action: Play) -> None:
        await self.stop_fetch(quiet=True)
        if self.queue:
            log.info("cleared %d queued", len(self.queue))
        self.queue.clear()
        self.pass_boop_id = action.boop_id
        await self._play_item(action)

    async def enqueue(self, action: Play) -> None:
        reason = protocol.deferred_mismatch(action, self.pass_boop_id)
        if reason:
            log.info("dropped: %s", reason)
            return
        self.queue.append(action)
        log.info("queued pos %s, %d in the queue", action.pos, len(self.queue))
        if self.current is None:
            await self._play_item(self.queue.popleft())

    async def _play_item(self, action: Play) -> None:
        """The download stands in for playing. A cancelled one never ends."""
        self.current = self.last_play = action
        self._set_paused(False)
        try:
            await self.fetch(action)
        except asyncio.CancelledError:
            if self.current is action:
                self.current = None
            raise
        self._ended(action)

    def _ended(self, action: Play) -> None:
        if action.pos is None:
            self._next(action)
            return

        async def answer(text: str) -> None:
            if text.strip().lower() in ("y", "yes"):
                log.info("   accepted")
                await self.send_finished(action)
            else:
                log.info("   declined")
            self._next(action)

        self.console.ask(Prompt(f"Send finished for pos {action.pos}? [y/N]", answer))

    def _next(self, ended: Play) -> None:
        if self.current is ended:
            self.current = None
        if self.current is None and self.queue:
            self._spawn(self._play_item(self.queue.popleft()))
        elif self.current is None:
            log.info("idle")

    async def send_finished(self, action: Play, pos: int | None = None) -> None:
        if action.slug is None:
            log.warning("That play has no boop slug to report")
            return
        await self.publish(self.topics.finished, protocol.finished_message(action, pos))

    async def stop(self) -> None:
        await self.stop_fetch()
        if self.queue:
            log.info("cleared %d queued", len(self.queue))
        self.queue.clear()
        self.current = None
        self.pass_boop_id = None
        self._set_paused(False)

    def _set_paused(self, paused: bool) -> None:
        self.paused = paused
        if paused:
            self.unpaused.clear()
        else:
            self.unpaused.set()

    async def control(self, name: str) -> None:
        """Acts like the box's own buttons, then reports right away."""
        if name == "resume":
            if self.player == "paused":
                self._set_paused(False)
                log.info("resumed")
            else:
                log.info("resume ignored: %s", self.player)
        elif name == "pause":
            if self.player == "playing":
                self._set_paused(True)
                log.info("paused")
            else:
                log.info("pause ignored: %s", self.player)
        elif name == "stop":
            await self.stop()
        elif name in ("volume_up", "volume_down"):
            step = VOLUME_STEP if name == "volume_up" else -VOLUME_STEP
            self.volume = round(min(1.0, max(0.0, self.volume + step)), 2)
            log.info("volume %.2f", self.volume)
        await self.report_if_changed()

    async def fetch(self, action: Play) -> None:
        await self.stop_fetch(quiet=True)
        self.fetch_task = asyncio.current_task()
        log.info("fetching %s", action.url)
        started = time.monotonic()
        size = 0
        try:
            async with httpx.AsyncClient(timeout=30) as http:
                async with http.stream("GET", action.url) as response:
                    log.info(
                        "HTTP %s after %.2fs, content-type %s, content-length %s",
                        response.status_code,
                        time.monotonic() - started,
                        response.headers.get("content-type"),
                        response.headers.get("content-length"),
                    )
                    if response.status_code >= 400:
                        body = (await response.aread())[:200]
                        log.error("fetch failed: %s", body.decode(errors="replace"))
                        return
                    async for chunk in response.aiter_bytes():
                        await self.unpaused.wait()
                        if size == 0:
                            log.info(
                                "first audio byte after %.2fs",
                                time.monotonic() - started,
                            )
                        size += len(chunk)
        except httpx.HTTPError as err:
            log.error("fetch failed after %d bytes: %r", size, err)
            return
        except asyncio.CancelledError:
            log.info("fetch stopped after %d bytes", size)
            raise
        finally:
            if self.fetch_task is asyncio.current_task():
                self.fetch_task = None
        elapsed = max(time.monotonic() - started, 0.001)
        log.info(
            "fetched %d bytes in %.1fs (%.0f kbit/s)",
            size,
            elapsed,
            size * 8 / 1000 / elapsed,
        )
        if action.duration:
            log.info(
                "stream needs %.0f kbit/s for %ss of audio",
                size * 8 / 1000 / action.duration,
                action.duration,
            )

    async def stop_fetch(self, *, quiet: bool = False) -> None:
        task, self.fetch_task = self.fetch_task, None
        if task is None or task.done():
            if not quiet:
                log.info("Nothing is downloading")
            return
        task.cancel()
        await asyncio.wait({task})

    async def flash(self, action: Flash) -> None:
        secret = os.environ.get("BOOPBOX_OTA_SECRET")
        if not secret:
            log.error("Set BOOPBOX_OTA_SECRET to download firmware")
            return
        url = self.args.server_base_url.rstrip("/") + action.url
        log.info("downloading %s", url)
        digest = hashlib.md5(usedforsecurity=False)
        size = 0
        try:
            async with httpx.AsyncClient(timeout=30) as http:
                async with http.stream(
                    "GET", url, auth=(self.args.device_id, secret)
                ) as response:
                    if response.status_code != 200:
                        log.error("download failed: HTTP %s", response.status_code)
                        return
                    async for chunk in response.aiter_bytes():
                        digest.update(chunk)
                        size += len(chunk)
        except httpx.HTTPError as err:
            log.error("download failed: %s", err)
            return
        if digest.hexdigest() != action.md5:
            log.error(
                "md5 mismatch: got %s, expected %s", digest.hexdigest(), action.md5
            )
            return
        log.info("downloaded %d bytes, md5 ok", size)

        default = protocol.version_from_bin(action.url) or self.firmware

        async def answer(text: str) -> None:
            self.firmware = text.strip() or default
            log.info("rebooted as %s", self.firmware)
            await self.publish_version()

        self.console.ask(
            Prompt(f"Version to report after the reboot [{default}]:", answer)
        )

    async def finish(self, args: list[str]) -> None:
        play = self.last_play
        if play is None:
            log.warning("Nothing has played yet")
            return
        try:
            pos = int(args[0]) if args else play.pos
        except ValueError:
            log.warning("pos must be a number")
            return
        if pos is None:
            log.warning("The last play wasn't part of a pass. Use finish <pos>")
            return
        await self.send_finished(play, pos)

    # ---- CLI ----

    async def repl(self) -> None:
        log.info("Type help for commands")
        while True:
            self.console.show_prompt()
            line = await self.console.lines.get()
            self.console.prompt_shown = False
            if line is None:
                return
            if self.console.prompts:
                prompt = self.console.prompts.popleft()
                log.debug("%s %s", prompt.question, line)
                await prompt.answer(line)
                continue
            log.debug("mock> %s", line)
            if not await self.command(line):
                return

    async def command(self, line: str) -> bool:
        """Runs one command line. False means quit."""
        try:
            words = shlex.split(line)
        except ValueError as err:
            log.warning("Can't parse that: %s", err)
            return True
        if not words:
            return True
        name, args = words[0].lower(), words[1:]
        if name == "boop":
            await self.boop(args)
        elif name == "finish":
            await self.finish(args)
        elif name == "version":
            await self.publish_version()
        elif name == "report":
            await self.publish_status()
        elif name in ("volume_up", "up"):
            await self.control("volume_up")
        elif name in ("volume_down", "down"):
            await self.control("volume_down")
        elif name == "stop":
            await self.stop()
        elif name == "status":
            downloading = self.fetch_task is not None and not self.fetch_task.done()
            log.info(
                "device=%s mqtt=%s firmware=%s chip=%s last_slug=%r downloading=%s "
                "player=%s volume=%.2f playing_pos=%s queued=%s pass_boop=%s",
                self.args.device_id,
                "connected" if self.client else "disconnected",
                self.firmware,
                self.args.chip,
                self.last_slug,
                downloading,
                self.player,
                self.volume,
                self.current.pos if self.current else None,
                [play.pos for play in self.queue],
                self.pass_boop_id,
            )
        elif name in ("help", "?"):
            self.console.write(HELP)
        elif name in ("quit", "exit"):
            return False
        else:
            log.warning("Unknown command %r. Type help for commands", name)
        return True


def _json(message: dict) -> str:
    return json.dumps(message, separators=(",", ":"))


def _payload_bytes(message: aiomqtt.Message) -> bytes:
    payload = message.payload
    if isinstance(payload, bytes | bytearray):
        return bytes(payload)
    return b"" if payload is None else str(payload).encode()


def _describe(action: Play) -> str:
    name = action.title or action.slug or "stream"
    if action.duration:
        name = f"{name} ({action.duration}s)"
    return name if action.pos is None else f"{name} pos {action.pos}"


def _setup_logging(console: Console, log_file: str | None) -> None:
    log.setLevel(logging.DEBUG)
    log.propagate = False
    handler = ConsoleHandler(console)
    handler.setLevel(logging.INFO)
    handler.setFormatter(
        logging.Formatter("%(asctime)s.%(msecs)03d %(message)s", datefmt="%H:%M:%S")
    )
    log.addHandler(handler)
    if log_file:
        file_handler = logging.FileHandler(log_file)
        file_handler.setLevel(logging.DEBUG)
        file_handler.setFormatter(
            logging.Formatter("%(asctime)s %(levelname)s %(message)s")
        )
        log.addHandler(file_handler)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Interactive mock BoopBox.")
    parser.add_argument("--broker", default="192.168.86.76")
    parser.add_argument("--port", type=int, default=1884)
    parser.add_argument("--device-id", default="mock-box")
    parser.add_argument("--username", help="defaults to the device id")
    parser.add_argument("--server-base-url", default="http://192.168.86.76:9685")
    parser.add_argument("--firmware", default="0.3.3")
    parser.add_argument("--chip", default="esp32s3")
    parser.add_argument("--battery", type=int, default=81, help="reported percent")
    parser.add_argument("--rssi", type=int, default=-60, help="reported dBm")
    parser.add_argument("--slug", default="boop/example", help="first boop's slug")
    parser.add_argument("--log-file", help="also log here, with debug detail")
    return parser.parse_args(argv)


async def _run(args: argparse.Namespace) -> None:
    console = Console(asyncio.get_running_loop())
    _setup_logging(console, args.log_file)
    if not os.environ.get("BOOPBOX_MOCK_PASSWORD"):
        log.warning("BOOPBOX_MOCK_PASSWORD isn't set. Connecting without a password")
    box = MockBox(args, console)
    mqtt = asyncio.create_task(box.run_mqtt())
    try:
        await box.repl()
    finally:
        # A clean disconnect skips the will, so say offline first.
        await box.publish_offline()
        mqtt.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await mqtt
        await box.stop_fetch(quiet=True)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    with contextlib.suppress(KeyboardInterrupt):
        asyncio.run(_run(args))
    return 0
