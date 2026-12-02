# 26 — Write to tag in the editor

Step 4 (Mappings) · Depends on: 23, 21 · Size: S

## Goal

"Write to tag" in the Details section.

## Changes

- A box select limited to boxes the user can `device.control` (from `/api/me`
  and `useAllDevices`), and Send. Hidden when there are none.
- Help text: the next tag tapped on that box within 30 seconds is written
  with this slug, the tag then has to be lifted and tapped again to play, and
  the box doesn't report whether the write worked.
- A success notification says the command was sent.

## Tests

Box list filtering; request body; hidden without control.

## Review focus

Works while the draft is dirty, since the slug can't change.
