# 61 — Server settings hooks, fields and labels

Step 9 (Server settings) · Depends on: 60, 18 · Size: M

## Goal

One field component per setting kind, labelled from translations.

## Changes

- Regenerate the API types. Hooks with key `['server settings']`: list, update,
  reset.
- `src/locales/en/serverSettings.json`, nested by key path under `keys`
  (`mqtt.host` → `{keys: {mqtt: {host: {label, help}}}}`), plus `groups.<id>`
  titles. Every shown key has a label and help. An unknown key is labelled with
  the key itself.
- `SettingField` picks a control from `kind`:
  - integer → `NumberInput` with min and max
  - boolean → `Switch`
  - enum → `Select` with the raw choices (no enum key is shown yet)
  - string → `TextInput`, or `Textarea` when `max_length` exceeds 1024
    (`mqtt.tls_ca`); `min_length` and `max_length` from the entry
  - secret → shows "set" / "not set" with a Replace action opening a
    `PasswordInput`
- Read-only when not `editable`.
- Test against `server-setting-keys.json` (task 17): every shown key has a
  `label` and `help` in English.

## Tests

Each kind renders and emits typed values; read-only state; the label coverage
test.

## Review focus

Setting keys contain dots, so they're nested in the JSON. That relies on
i18next's default `.` key separator.
