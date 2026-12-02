# 64 — Reconcile the design notes

Step 10 (Docs) · Depends on: 63 · Size: S

## Goal

The planning notes match what was built.

## Changes

- deferred.md: drop anything that shipped (list paging); add anything that was
  cut: the unsaved-change navigation guard, which needs a data router
  (`createBrowserRouter`) for `useBlocker`; `streaming.mode` on the Server
  settings page; the firmware reading `boopbox_device_token`.
- data_design.md: fix any route or behavior references that changed (none
  found).
- Out of scope: ui_design.md and server_design.md are left as written. The
  decisions in summary.md stand as the record of what changed.

## Tests

None (docs only).
