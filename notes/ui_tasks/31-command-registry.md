# 31 — Command registry, `device.manage` and the commands route

Step 7 · Depends on: 30 · Size: M

## Goal

`POST /api/devices/{device_id}/commands` sends a registered command to one box.
See [box_control_design.md](../box_control_design.md#commands-ui-to-server-to-box).

## Changes

- `app/commands.py`: the registry. Each entry has a name, a permission and an
  arguments model. Entries: `resume`, `pause`, `stop`, `volume_up`,
  `volume_down`, all `device.control`, no arguments.
- `app/models.py`: the new names in `CmdName`. The five send as the thin `Cmd`.
- `app/permissions.py`: `device.manage`, scope `both`, "update and administer
  a box". The grant rules treat it like `device.control`: it needs
  `device.view` on the box or everywhere.
- `ErrorCode.device_offline` and `ErrorCode.command_unsupported` (both 409) in
  `HTTP_STATUS` and the UI's `errors` namespace.
- `MqttService.send_device_cmd(device_id, cmd)`, per box only, raising
  `MqttNotConnected`.
- The route, with the checks in the order the design lists. 202, no body.
  Logged at info with user, box and command.

## Tests

Unknown name; each permission combination, including a 403 before a 404;
revoked and deleted boxes; offline, no status and unsupported command; not
connected; payload and topic through a fake publisher; never broadcast;
`device.manage` in the catalog and its grant rule.

## Review focus

The order of checks: nothing about a box leaks to someone without the
permission.
