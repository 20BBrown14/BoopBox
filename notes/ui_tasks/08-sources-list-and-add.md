# 08 — Sources list and Add modal

Step 2 (Sources) · Depends on: 04, 07 · Size: M

## Goal

The `/sources` screen's list and the Add modal.

## Changes

- `features/sources/api.ts`: `useSourceTypes`, `useSources`, `useSource`,
  `useCreateSource`.
- `SourcesPage`: name, type, URL, status badges (disabled, no credential).
  Sorted by name by default. Route and nav item behind `sources.manage`.
- `AddSourceModal`: type select, then name, URL, credential (password field)
  and the type's settings fields from `/api/source-types`. Server `field`
  errors map onto the form, including `settings.<key>`.
- `openSource.tsx` and `/sources/:id` redirect, like devices.
- `locales/en/sources.json` with verbose help text for each field and each
  type's settings (Jellyfin: what the API key and user id are used for).

## Tests

List renders and sorts; nav hidden without the permission; form renders from
metadata; credential not kept in the query cache after create; field errors.

## Review focus

The credential only lives in form state.
