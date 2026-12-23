# 41 — Copying a mix: server

Step 8 · Depends on: 40 · Size: S

## Goal

`POST /api/mixes/{mix_id}/copy`, which the UI calls Duplicate on your own mix
and Copy on anyone else's. See [mixes_design.md](../mixes_design.md#copying).

## Changes

- Repository: copy a mix's settings, live entries and visible boxes in one
  transaction.
- Route: `mixes.edit` (403 for any id without it), then can see the mix, else
  404. The name is kept for a copy and becomes "{name} copy" for a duplicate.
  The slug is proposed from the new name. 201 with the new detail.

## Tests

The copy's owner, `public`, name, settings, entries in order with titles and
health, and slug. A duplicate's name, shortened at the limit. Boxes the copier
can't see are dropped; `all_devices` is kept. No progress row. A private mix of
someone else is 404; without `mixes.edit`, 403.
