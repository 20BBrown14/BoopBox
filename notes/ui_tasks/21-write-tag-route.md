# 21 — `POST /api/mappings/{id}/write-tag`

Step 4 (Mappings) · Depends on: 15 · Size: S

## Goal

Send a box the `write_tag` command for a mapping's slug.

## Changes

- `app/protocol.py`: `write_tag` in `CmdName` and a `slug` field on the
  command model; `MqttService` sends it on the per-device topic only.
- `ErrorCode.mqtt_unavailable` (503), raised when the MQTT client isn't
  connected (`send_cmd` raises `RuntimeError` today). Add it to `HTTP_STATUS`
  and the UI's `errors` namespace.
- Route: `mappings.edit` plus `device.control` on `device_id`. The device must
  be live and not revoked, otherwise `invalid_request` on `device_id`.
- Returns 202 with no body.

## Tests

Permission combinations; revoked and unknown device; payload and topic via a
fake publisher; never sent to `boopbox/all/cmd`; not connected is 503
`mqtt_unavailable`.

## Review focus

`POST /api/ota/update` has the same not-connected gap (it returns 500). Not
fixed here; noted in deferred.md.
