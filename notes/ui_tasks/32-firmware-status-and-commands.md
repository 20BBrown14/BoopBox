# 32 — Firmware: status, last will and the control commands

Step 7 · Depends on: 30, 31 (for the names) · Size: M

## Goal

The box reports its status and acts on the five control commands. See
[box_control_design.md](../box_control_design.md#firmware).

## Changes

- `firmware/BoopBox.yaml`, version 0.5.0.
- `mqtt:` will message on `boopbox/${device_id}/status`, retained,
  `{"v":1,"online":false}`.
- `publish_status` script, retained, called on connect after the version
  report.
- A 1 s interval publishing when `player`, `volume`, `muted`, `slug` or `pos`
  changed, and a 60 s interval publishing always.
- `cmd` handler: `resume`, `pause`, `stop` (with `drop_pass`), `volume_up` and
  `volume_down`, each running the same actions as its button.

## Tests

No automated tests. On the box: boot shows `online: true` retained; pulling
power shows the will after the keepalive; each command acts and the next status
shows it; holding a volume button sends at most one status a second.

## Review focus

The retained flag on every status publish, so a server restart never sees a
stale one from before the last change.
