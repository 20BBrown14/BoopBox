# 26 — Write to tag in the editor

Step 4 (Mappings) · Depends on: 23, 21 · Size: S

## Goal

"Write to tag" in the Details section.

## Changes

- In the editor's Details section. A box select limited to boxes the user
  can `device.control` (from `/api/me` and `useAllDevices`), and Send.
  Hidden when there are none.
- Help text, one short sentence: the next tag booped on that box is written
  with this slug.
- A success notification says the command was sent.

## Tests

Box list filtering; request body; hidden without control.

## Review focus

Works while the draft is dirty, since the slug can't change.
