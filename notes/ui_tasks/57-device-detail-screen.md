# 57 — Device detail panel

Step 8 (Devices) · Depends on: 56 · Size: M

## Goal

View a box and, with `devices.manage`, manage it, in the panel over the
devices list.

## Already in place (task 56)

- `features/devices/DevicePanel.tsx`: a `BottomPanel` shell like `UserPanel`.
  The title is the friendly name (or the id) with the revoked badge, and the
  body only shows the id. A 404 closes the panel, as for users.
- The open device is router state on `/devices` (`openDevice.tsx`).
  `/devices/:id` redirects to `/devices` with that device open.
- Hooks in `features/devices/api.ts`: `useDevice`, and
  `useRegenerateOtaSecret` / `useRegenerateDeviceToken` (secret mutations,
  `reset()` from the reveal's `onDone`). Add `useUpdateDevice` and
  `useDeleteDevice` here.

## Changes

Sections in `DevicePanel`, the way the user panel is split:

- Read-only details: id, friendly name, MQTT account, last seen, firmware,
  whether each credential is provisioned.
- With `devices.manage`:
  - edit form (friendly name, MQTT account)
  - revoke / unrevoke switch, with a confirm step for revoking
  - regenerate OTA secret and regenerate device token, each through
    `confirmDanger` (the box stops working until it's reflashed), then
    `SecretReveal` with the same `secrets.yaml` hint as the add flow
  - delete in a danger zone, then close the panel (like deleting a user)
- Without it, the controls aren't rendered.
- A 403 for the requested device (a `/devices/:id` link to a box the user
  can't see) shows the NoPermission message in the panel body instead of the
  generic error and retry. A 404 keeps closing the panel.

## Tests

View-only rendering; the re-key flow; revoke confirms first; delete closes the
panel; a 403 shows the no-permission message.
