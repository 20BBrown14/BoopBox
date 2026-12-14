# 30 — Box status: topic, store and device reads

Step 7 (Box status and controls) · Depends on: — · Size: M

## Goal

The server keeps each box's latest status report and returns it on the device
routes. See [box_control_design.md](../box_control_design.md#status-box-to-server).

## Changes

- `app/models.py`: `DeviceStatus` with `v`, `online`, and the other fields
  optional, so the last will validates.
- `app/mqtt/handler.py`: `parse_status`, dropping bad JSON, a bad `v` and an
  invalid structure, like `parse_version_reply`.
- `app/mqtt/service.py`: subscribe to `boopbox/+/status`, route the suffix, keep
  `{device_id: (DeviceStatus, received_at)}` in memory. A last will updates
  `online` and `received_at` and keeps the other last-known fields. Reports
  other than the will touch `last_seen_at`.
- Deleting a device publishes an empty retained payload to its status topic,
  best effort: a broker that's down is logged, not an error.
- `mosquitto/aclfile`: `pattern write boopbox/%u/status`, and the contract
  comment at the top.
- `GET /api/devices` and `GET /api/devices/{id}`: `status` (the fields plus
  `reported_at`), or null.

## Tests

Parsing (good, unsupported `v`, will-only payload, bad fields); a will after a
full report keeps the old fields; inactive boxes are dropped; `status` on both
device routes; delete clears the retained topic through a fake publisher.

## Review focus

The in-memory store is per process. That's fine with one worker, which is how
the app runs.
