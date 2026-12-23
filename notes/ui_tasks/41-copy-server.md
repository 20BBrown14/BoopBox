# 41 — Copying a mix: server

Step 8 · Depends on: 40 · Size: S

## Goal

`POST /api/mixes/{mix_id}/copy`. See
[mixes_design.md](../mixes_design.md#copying).

## Changes

- Repository: copy a mix's settings, live entries and boxes in one
  transaction, with a slug proposed from the name.
- Route: `mixes.edit` and can see the mix, else 404 or 403. 201 with the new
  detail.

## Tests

The copy's owner, `public`, settings, entries in order with titles and health,
and slug. Boxes the copier can't see are dropped; `all_devices` is kept. No
progress row. A private mix of someone else is 404; without `mixes.edit`, 403.
