# BoopBox — Deferred Items

Things deliberately left out of a milestone, with where they were decided.
Remove an item when it ships.

## Web UI and management API

Left out of the admin-foundation milestone. Items marked *(media milestone)*
are scheduled in [ui_design.md](ui_design.md) and come off this list when they
ship.

### Features

- **Media sources UI** (`sources.manage`): add, edit, enable/disable, delete,
  replace the credential. Until then sources and mappings are added with SQL
  (see the README). *(media milestone)*
- **Mappings UI** (`mappings.edit`): create and edit slug mappings, reorder
  entries, box scope, play order and type. *(media milestone)*
- **Jellyfin browse proxy** for picking items and collections in the mapping
  editor, without exposing source credentials. *(media milestone, as the
  per-type `Browser` adapter)*
- **Unmapped tags screen** ("unknown tag, set it up?") from `tags.last_slug`.
  *(media milestone, as the Tags screen)*
- **Entry health list**: entries with `status = 'missing'`, replace or re-check.
  *(media milestone, as the "Needs attention" filter and the editor's entry
  status)*
- **Boop history screen**, with filters and paging.
- **Authentication history screen**, with filters and paging.
- **Backups UI**: list, last success and failures, manual backup, and the
  reminder to save the encryption keys when backups are first enabled.
- **OTA management UI** (`ota.manage`): manifest version, firmware status per
  box, check-now.
- **Device commands** (`device.control`): check-now nudge per box, play from the
  UI. Write to tag is in the media milestone.
- **Google and Jellyfin login**, including invite redemption with them.
- **Self-service profile**: change own display name without `users.manage`
  (also an open question in data_design.md).
- **Admin password reset.** Re-invite covers lost access for now.
- **Permission groups with a grant ceiling.** Group permissions into tiers and
  only let a user grant groups at or below their own highest one. Today
  `users.manage` can grant anything, including itself.
- **Device settings** (per-box configuration), as a separate kind from server
  settings.
- **Read-only access to mappings and tags.** Both need `mappings.edit` for
  now.
- **Artwork from sources** in the item picker and entry list. Needs an image
  proxy so the browser never talks to the source.
- **Artist entries.** Artists are browse-only because `members()` doesn't
  expand them.
- **Drag-and-drop entry reordering.** Up and down buttons for now.
- **Periodic re-indexing of sources.** A seed runs when a source is added or
  changed, and on Re-index. Types never change and box set answers are checked
  against their Etag, so no schedule is planned.
- **Hints behind a `?` icon.** Move each field's hint behind a `?` icon next
  to its label that shows the hint on hover. Hints are already one short
  sentence, or none.
- **Unsaved-changes guard on in-app navigation.** The mapping editor asks
  before closing the drawer or switching mappings, and the browser warns on
  reload or tab close. Leaving through the nav or Back isn't guarded, because
  `useBlocker` needs a data router and the app uses `BrowserRouter`.
- **Icons in the side nav.** Give each nav item an icon next to its label.

### Server settings

- **Rotating generated secrets** (`secrets.stream`, `secrets.auth_token`) from
  the UI.
- **Keyring reload** from the UI, and the **re-encrypt job** with its per-`kid`
  progress.
- **Live MQTT reconnect** when `mqtt.*` settings change. Until then the UI says a
  restart is needed.
- **`streaming.mode` on the Server settings page.** Hidden until the server
  implements `redirect`.

### Engineering

- **Playwright end-to-end tests** against a real server.
- **TanStack Router**, if the history and mapping screens make URL search
  params heavy enough to want typed routes.
- **Unsaved-change guard on navigation.** `useBlocker` needs a data router
  (`createBrowserRouter`); the app uses the declarative `BrowserRouter`. The
  mapping editor only guards closing and switching inside its own drawer.
- **Revoking a single token.** Revocation is per user (`token_version`).
- **Accessibility audit** beyond Mantine's defaults.
- **Unicode-aware sorting.** Text sorts fold ASCII only (`lower()`), except
  sources, which sort on the fully case-folded `name_key`.
- **`POST /api/ota/update` when MQTT is down** returns 500. Write to tag
  catches `MqttNotConnected` and returns `mqtt_unavailable` (503); the OTA
  trigger could do the same.

### Translation

- **Languages beyond English.**
- **Translatable server validation messages**: the server returns a reason code
  and parameters instead of an English `message`.
- **Language preference stored on the user**, so it follows them across
  browsers. Needs a schema change.
- **Right-to-left layouts** (Mantine `DirectionProvider`).

## Firmware

- **Device token in the firmware.** The UI hands out `boopbox_device_token` for
  `secrets.yaml`, but the firmware doesn't read it yet.
- **Write-tag result.** The box sends no reply to `write_tag` in protocol v1,
  so the UI can only say the command was sent.
