# 43 — Mix drawer: read-only, public, copy and owner

Step 8 · Depends on: 41, 42 · Size: M

## Goal

The drawer follows `can_edit`, and adds the public switch, copying and the
owner select. See [mixes_design.md](../mixes_design.md#mix-drawer).

## Changes

- Read-only mode for the editor and entries: no inputs, Save, reorder,
  remove, replace, Check entries or danger zone.
- Public switch with its hint, saved with the rest of the draft. Until then
  `saveBody` in `draft.ts` sends the loaded `mix.public` back unchanged.
- Boxes field: visible boxes only, and the hidden-box note.
- Delete disabled with hidden boxes, with its hint.
- Copy button with `mixes.edit`, labeled **Duplicate** on your own mix and
  **Copy** on anyone else's: opens the copy and focuses Write to tag with the
  "Copied." or "Duplicated." message.
- Owner section with a user select, server owner only.

## Tests

Read-only for another user's public mix; editable for owner and server owner;
public in the save body; the hidden-box note; Delete disabled with hidden
boxes; copy opens the new mix; owner change sends the request and hides for
others.
