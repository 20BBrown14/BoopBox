# 36 — "Administer box" in the permissions editor

Step 7 · Depends on: 31 · Size: S

## Goal

Grant `device.manage` per box or everywhere from the user's permissions.

## Changes

- `features/auth/can.ts`: `device.manage` in `Permission`.
- `features/users/PermissionsSection.tsx`: a third per-box column and its
  "all boxes" switch. `withoutOrphanedControl` and the View toggle drop
  `device.manage` along with `device.control` when View goes.
- Labels in the `permissions` namespace: "Administer box" for the per-box
  column. The global "Administer boxes" label already exists from task 31.

## Tests

Granting and removing per box and everywhere; removing View removes Administer;
read-only mode.
