# 09 — Source drawer

Step 2 (Sources) · Depends on: 08 · Size: M

## Goal

The source detail drawer from ui_design.md "Sources screen".

## Changes

- `SourcePanel` in a `BottomPanel`, following `DevicePanel`'s open and switch
  behavior. It waits for `/api/source-types` so the Edit form knows the
  type's settings.
- Sections:
  - Details: type, URL, entry count, added, updated.
  - Settings (edit): name, URL and settings with one Save that sends only
    what changed. Once the URL differs from the saved one (`sameUrl`, close
    to the server's normalization), a required credential field appears and
    is sent with it. If the server still asks for one, a notification says
    why.
  - Credential: badge, and "Replace credential" opens a modal with a
    password field (`PUT /secret`).
  - Connection: "Check connection" shows success or the translated failure.
  - Status: the Enabled switch saves on toggle; disabling confirms with the
    entry count, enabling doesn't.
  - Danger zone: delete, with the name and `entry_count` in the confirm.
- Hooks: `useUpdateSource`, `useReplaceSourceSecret`, `useCheckSource`,
  `useDeleteSource`. Writes invalidate `['sources']` and `['mappings']`.

## Tests

Each section's request; a URL change needs and sends the credential, the
same URL written differently doesn't; check shows success and the translated
failure; disable confirm shows the count, cancel sends nothing; delete
confirm names the source and count; replaced and URL-change credentials
aren't cached.

## Review focus

Help text says what disabling and deleting do to entries.
