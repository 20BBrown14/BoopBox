# 08 — Sources list and Add modal

Step 2 (Sources) · Depends on: 04, 07 · Size: M

## Goal

The `/sources` screen's list and the Add modal.

## Changes

- `features/sources/api.ts`: `useSourceTypes` (`staleTime: Infinity`),
  `useSources`, `useSource`, `useCreateSource`. Every hook that sends a
  credential is a `useSecretMutation` and is `reset()` after success, so the
  mutation cache drops the variables.
- `queryKeys`: `sourceTypes`, `sources.{all,list,detail}` and
  `mappings.all` (for invalidation before the mappings screens exist).
- `SourcesPage`: name, type, URL, status badges (disabled, no credential).
  Sorted by name by default. Route and nav item (after Devices, for now)
  behind `sources.manage`.
- `AddSourceModal`: type select (shown even with one type, preselected), then
  name, URL, credential (password field) and the type's settings fields from
  `/api/source-types`. The form is only mounted while the modal is open, so
  closing it drops what was typed. Server `field` errors map onto the form,
  including `settings.<key>`; conflicts on `name` / `base_url` get their own
  text. After create, the new source opens in the drawer.
- `sourceText.ts`: type, credential and setting labels/hints by type, falling
  back to the raw type or key for one the UI doesn't know.
- `openSource.tsx` and `/sources/:id` redirect, like users.
- `locales/en/sources.json` with verbose help text for each field and each
  type's settings (Jellyfin: what the API key and user id are used for). The
  user id hint describes the planned browsing behaviour; task 10 confirms it.

## Tests

List renders and sorts; nav and page hidden without the permission; form
renders from metadata; credential not kept in the query cache after create;
client checks; conflicts and a `settings.user_id` error land on their fields;
cancel drops the typed credential.

## Review focus

The credential only lives in form state.
