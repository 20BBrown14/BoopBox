# 35 — Controls in the device drawer

Step 7 · Depends on: 31, 34 · Size: S

## Goal

Buttons that send the box's commands. See
[box_control_design.md](../box_control_design.md#device-drawer).

## Changes

- `ControlsSection`, shown with `device.control` on the box. One button per
  name in `status.commands`, with icon and label from a map keyed by command
  name in `features/devices/commands.ts`. A name missing from the map shows as
  the name.
- Disabled while offline or with no status, with the hint "The box is
  offline."
- A `useSendCommand(deviceId)` mutation; on success the device query refetches
  after 1 s. Errors show through the usual error text, including the two new
  codes.
- Strings in the `devices` namespace.

## Tests

Buttons follow `commands` and permissions; offline disables them; each sends
the right body; a 409 and a 503 show their messages.
