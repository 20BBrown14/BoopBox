# 02 — Sorting on the users and devices lists

Step 1 (Sorting) · Depends on: 01 · Size: S

## Goal

`GET /api/users` and `GET /api/devices` accept `sort` and `order`.

## Changes

- `UserSort`: `id`, `display_name` (`lower()`), `last_login_at`.
- `DeviceSort`: `id`, `name` (`lower(coalesce(friendly_name, id))`),
  `last_seen_at`.
- `app/db/users.py` `list_users` and `app/db/devices.py` `list_all` /
  `list_for_user` take a required `sort: Sort` keyword and use `apply_sort`.
  The route default is id ascending. Users used to default to display name
  (`NOCASE`); they now default to id like every other list.
- `npm run gen:api`.

## Tests

Each field in both orders for both lists; the device-visibility list sorts the
same way; unknown `sort`/`order` values are 422. The two users tests that
assumed display-name order now pass `Sort("display_name")`.

## Review focus

The per-device visibility query still filters correctly with the new order.
