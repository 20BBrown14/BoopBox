# 34 — Status in the device drawer and list

Step 7 · Depends on: 30 · Size: M

## Goal

Show each box's status. See
[box_control_design.md](../box_control_design.md#screens).

## Changes

- `status` is already in the generated types and `deviceFixture` (null), from
  tasks 30 and 31.
- `StatusSection` in the device drawer: online badge, last seen, player state
  with slug and position, volume bar and muted badge, battery and signal, and
  "No status yet." with no report.
- `useDevice` polls every 5 s while the drawer is open.
- Devices list: an online dot beside the name and a player column.
- Strings in the `devices` namespace.

## Tests

Vitest with MSW: each player state, offline after a will (last values still
shown), no status, the list dot and column, and that polling only runs while
the drawer is open.
