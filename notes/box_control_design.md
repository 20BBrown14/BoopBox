# BoopBox — Design: Box status and controls

Planning doc for the box status and controls milestone. A box reports its
state over MQTT, the server keeps the latest report, and the UI shows it in the
device drawer with buttons that send commands back. Builds on
[data_design.md](data_design.md) and [ui_design.md](ui_design.md); the MQTT
contract it extends is [server/docs/mqtt.md](../server/docs/mqtt.md), which is
updated when the work ships. Tasks are in [ui_tasks/summary.md](ui_tasks/summary.md),
30 onward.

## Table of contents

- [Scope](#scope)
- [Decisions](#decisions)
- [Status: box to server](#status-box-to-server)
- [Commands: UI to server to box](#commands-ui-to-server-to-box)
- [Permissions](#permissions)
- [Endpoints](#endpoints)
- [Firmware](#firmware)
- [Mock box](#mock-box)
- [Screens](#screens)
- [Left out](#left-out)

## Scope

In:

- A retained status report from each box, with online and offline from the
  MQTT last will.
- The latest status per box on the device API and in the UI.
- Commands `resume`, `pause`, `stop`, `volume_up` and `volume_down`, sent from
  the device drawer.
- A command registry that names each command's permission and arguments, so
  later commands are an entry plus firmware support.
- A per-box `device.manage` permission for administering a box.

Out: see [Left out](#left-out).

## Decisions

| Question | Decision |
|----------|----------|
| Wire name for "play" | `resume`. The UI labels it "Play". `play` stays the topic for streams. |
| Where status lives | In server memory. The retained topic refills it after a restart. |
| Command to an offline box | Rejected with `device_offline` (409). Commands aren't retained, so it would be lost. |
| Live updates | The UI polls every 5 s while the drawer is open. |
| Who sees status | `device.view` on the box. |
| Command log | Server log only. |
| Permissions | `write_tag` and the five controls need `device.control`. `flash` and later admin commands need the new per-box `device.manage`. |

## Status: box to server

**Topic:** `boopbox/<id>/status`, box to server, **retained**.

```json
{
  "v": 1,
  "online": true,
  "player": "playing",
  "volume": 0.4,
  "muted": false,
  "slug": "boop/zelda",
  "pos": 2,
  "battery": 81,
  "rssi": -63,
  "uptime": 5321,
  "commands": ["resume", "pause", "stop", "volume_up", "volume_down"]
}
```

| Field | Type | Notes |
|-------|------|-------|
| `v` | int | Protocol version. Version-checked; a bad `v` is dropped. |
| `online` | bool | `false` only in the last will. |
| `player` | string | `idle`, `playing` or `paused`. |
| `volume` | number | 0 to 1. |
| `muted` | bool | |
| `slug` | string \| null | The boop slug of what's playing or paused. Null when idle. |
| `pos` | int \| null | The item's `pos` when it's part of a pass. |
| `battery` | int \| null | Percent, null when the gauge isn't read. |
| `rssi` | int \| null | WiFi signal in dBm. |
| `uptime` | int | Seconds since boot. |
| `commands` | string[] | The commands this firmware accepts on `cmd`. |

Every field except `v` and `online` is absent in the last will.

- **Last will.** The box connects with a will of `{"v":1,"online":false}` on
  its status topic, retained. The broker publishes it when the box drops off
  without disconnecting.
- **When the box publishes.** A full status on every connect. Then whenever
  `player`, `volume`, `muted`, `slug` or `pos` changes, at most once a second,
  and a heartbeat every 60 s for battery, signal and uptime.
- **Server.** Subscribes to `boopbox/+/status`, drops reports from unknown,
  deleted and revoked boxes like every other topic, and keeps the latest
  report per box with its receive time. Reports also touch `last_seen_at`,
  except the last will.
- **Deleting a box** clears its retained status by publishing an empty retained
  payload to the topic, so the broker doesn't hand it back later.
- **ACL.** Boxes may write `boopbox/%u/status`. Mosquitto checks the will topic
  against the same rule when the box connects.

## Commands: UI to server to box

**Wire format:** the existing `boopbox/<id>/cmd` topic with a flat name, per box
only, never broadcast:

```json
{ "v": 1, "cmd": "pause" }
```

A command with arguments adds fields, as `flash` and `write_tag` already do.
There is no reply. The next status shows the effect.

**Registry** (`app/commands.py`): one entry per command the API accepts, with
its name, permission, and a pydantic model for its arguments (none for the
five controls).

| Command | Permission | Box does |
|---------|------------|----------|
| `resume` | `device.control` | Resumes if paused, like the play/pause button. Ignored otherwise. |
| `pause` | `device.control` | Pauses if playing. Ignored otherwise. |
| `stop` | `device.control` | What the Stop button does, including dropping the pass. |
| `volume_up` | `device.control` | One button step up, with the ring's volume bar. |
| `volume_down` | `device.control` | One button step down. |

`write_tag` keeps its own route under the mapping, which already needs
`device.control`, and isn't in the registry. `flash` stays with the OTA policy
for now; a `device.manage` entry for it is listed under [Left out](#left-out).

## Permissions

New catalog entry: `device.manage`, scope `both`, "update and administer a
box". The UI labels it "Administer box", since `devices.manage` (add and revoke
boxes) is one letter away. Like `device.control`, it needs `device.view` on the
box or everywhere, and dropping view drops it.

Nothing checks `device.manage` yet, so the permissions editor hides it until
the first feature that uses it, firmware updates from the UI. The server
catalog and its grant rule are in place.

## Endpoints

### `POST /api/devices/{device_id}/commands`

Body `{"name": "pause", "args": {}}`; `args` defaults to `{}`. Checks, in order:

1. `name` is in the registry, otherwise `invalid_request` (422) on `name`.
2. The command's permission on this box, globally or for the box (403). Checked
   before existence so it doesn't reveal ids.
3. The device is live and not revoked: `not_found` (404) for unknown or
   deleted, `invalid_request` on `device_id` for revoked.
4. `args` validate against the command's model (422).
5. The latest status says the box is online, otherwise `device_offline` (409).
   No status yet counts as offline.
6. The status lists the command, otherwise `command_unsupported` (409).
7. MQTT is connected, otherwise `mqtt_unavailable` (503).

Returns 202 with no body. Each send is logged at info with the user, box and
command.

### Status on device reads

`GET /api/devices` items and `GET /api/devices/{id}` gain `status`, null until
the box reports:

```json
"status": {
  "online": true, "player": "playing", "volume": 0.4, "muted": false,
  "slug": "boop/zelda", "pos": 2, "battery": 81, "rssi": -63, "uptime": 5321,
  "commands": ["resume", "pause", "stop", "volume_up", "volume_down"],
  "reported_at": "2026-12-14T20:47:59.860Z"
}
```

After a last will, everything but `online` and `reported_at` keeps its last
known value, so the drawer can still show the last battery reading. A will with
no earlier report leaves the other fields null and `commands` empty.

## Firmware

Version 0.5.0.

- **Last will** in the `mqtt:` block, retained, on the status topic. The
  `shutdown_message` publishes the same payload on a clean reboot, such as
  after an update, which skips the will.
- **`publish_status` script**, retained. An interval every second compares
  `player`, `volume`, `muted`, `slug` and `pos` with the last report and
  publishes when one changed, which also throttles bursts like holding a
  volume button. A 60 s interval always publishes.
- **`cmd` handler** gains the five commands, each running the same actions as
  its physical or web control.
- `commands` is a fixed list in the firmware.

## Mock box

- Connects with the same last will and publishes a full status on connect,
  with `player` following its download and queue state. Pausing stops reading
  the stream. Quitting publishes the offline status, since a clean disconnect
  skips the will.
- Prompts before acting on each new command, like it does for `play`, and
  publishes a status after acting.
- A `status` command already exists for local state; a new `report` command
  publishes the status by hand. `volume_up` and `volume_down` (or `up` and
  `down`) stand in for the box's volume buttons.

## Screens

### Device drawer

- **Status section**, for anyone who can see the box:
  - Online or offline badge, and the last-seen time, which moves here from
    Details.
  - Player state, with the slug and position when something is playing.
    While the box is offline it shows `- -`, since it's no longer true.
  - Volume as a bar, with a muted badge.
  - Battery percent and WiFi signal.
  - "No status yet." when the box hasn't reported, with `- -` in the other
    fields. Every field stays in place so the grid doesn't shift.
- **Controls section**, shown with `device.control` on the box: one button per
  command in the box's `commands` list, with its icon and label from a map
  keyed by command name. A name missing from the map shows as the name.
  Buttons are disabled while the box is offline, with the hint "The box is
  offline." With no status there are no buttons, only the hint. The section is
  hidden for a revoked box and for an online box that lists no commands. A
  failed send shows the error the usual way.
- The device query polls every 5 s while the drawer is open, and refetches
  1 s after a command.

### Devices list

An online dot next to each name and a player column (Playing, Paused, Idle,
or blank when offline or with no status). A box with no status has no dot. The
list doesn't poll.

### Permissions editor

Hidden for now (see [Permissions](#permissions)). Once something uses it: a
third per-box column, "Administer box", beside View and Control, with the
same rule that it needs View.

## Left out

- **Flash from the UI.** A `flash` registry entry under `device.manage` that
  resolves the bin from the firmware index for the box's chip, and an "Update
  firmware" button.
- **Check-now nudge** per box (`get_version`) and **play from the UI**.
- **Command history** in the UI.
- **Push updates** (server-sent events) instead of polling.
- **Status history**, such as battery over time.
