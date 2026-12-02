# 09 — Source drawer

Step 2 (Sources) · Depends on: 08 · Size: M

## Goal

The source detail drawer from ui_design.md "Sources screen".

## Changes

- `SourcePanel` in a `BottomPanel`, following `DevicePanel`'s open and switch
  behavior.
- Sections: Details, Edit (name, URL, settings), Credential (replace),
  Connection (check), Enable/disable switch, Danger zone (delete with
  `entry_count` in the confirm).
- Hooks: `useUpdateSource`, `useReplaceSourceSecret`, `useCheckSource`,
  `useDeleteSource`. Writes invalidate `['sources']` and `['mappings']`.

## Tests

Each section's request; check shows success and the translated failure;
delete confirm names the source and count; the replaced credential isn't
cached.

## Review focus

Help text says what disabling and deleting do to entries.
