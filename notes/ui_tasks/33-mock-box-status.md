# 33 — Mock box: status and control commands

Step 7 · Depends on: 30, 31 · Size: S

## Goal

The CLI mock box reports status and answers the control commands, so the UI
can be tested without hardware. See
[box_control_design.md](../box_control_design.md#mock-box).

## Changes

- `scripts/mock_box`: the last will, a retained full status on connect and
  after anything that changes it, `player` from the download and queue state,
  and a fake volume and battery.
- `resume`, `pause`, `stop`, `volume_up` and `volume_down` prompt before
  acting, like `play`. `commands` lists them.
- A `report` CLI command publishes the status by hand.
- Every status publish is logged like the other messages.

## Tests

`tests/test_mock_box.py`: the status message, parsing the new commands, and
that acting on each one changes the reported state.
