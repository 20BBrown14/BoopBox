# 37 — Docs for box status and controls

Step 7 · Depends on: 30–36 · Size: S

## Changes

- `server/docs/mqtt.md`: the `status` topic and last will in the topic map,
  messages and ACL sections; the five commands under `cmd`, and that a box
  lists what it accepts in its status `commands`.
- `notes/data_design.md`: `device.manage` in the permissions table and the
  rule that it needs `device.view`.
- `README.md`: the ACL line for boxes, and a note that the broker needs a
  reload after updating the ACL file.
- `notes/deferred.md`: the items under "Left out" in the design, and drop the
  "Device commands" line it replaces.
