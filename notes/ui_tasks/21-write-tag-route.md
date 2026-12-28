# 21 — `POST /api/mappings/{id}/write-tag`

Step 4 (Mappings) · Depends on: 15 · Size: S

## Goal

Send a box the `write_tag` command for a mapping's slug.

## Changes

- `app/models.py`: `write_tag` in `CmdName` and a `WriteTagCmd(v, cmd, slug)`
  model, like `FlashCmd`. `publish_write_tag` refuses the broadcast target,
  and `MqttService.send_write_tag(device_id, slug)` sends on the per-device
  topic only.
- `MqttNotConnected(RuntimeError)`, raised by every `send_*` when the client
  isn't connected. `ErrorCode.mqtt_unavailable` (503) in `HTTP_STATUS` and
  the UI's `errors` namespace.
- `all` is a reserved device id (server and the web Add device form), since
  `boopbox/all/cmd` is the broadcast topic.
- Route: `mappings.edit`; then the mapping exists (`not_found`); then
  `device.control` on `device_id`, globally or on that box (403, checked
  before existence so it doesn't reveal ids); then the device must be live
  and not revoked, otherwise `invalid_request` on `device_id`. Logged at info.
- Returns 202 with no body.

## Tests

Permission combinations; revoked and unknown device; payload and topic via a
fake publisher; never sent to `boopbox/all/cmd`; not connected is 503
`mqtt_unavailable`.

## Review focus

`POST /api/ota/update` has the same not-connected gap (it returns 500). Not
fixed here; noted in deferred.md.
