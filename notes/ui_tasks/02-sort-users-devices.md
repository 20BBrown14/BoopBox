# 02 — Sorting on the users and devices lists

Step 1 (Sorting) · Depends on: 01 · Size: S

## Goal

`GET /api/users` and `GET /api/devices` accept `sort` and `order`.

## Changes

- `UserSort`: `id`, `display_name` (`lower()`), `last_login_at`.
- `DeviceSort`: `id`, `name` (`lower(coalesce(friendly_name, id))`),
  `last_seen_at`.
- `app/db/users.py` `list_users` and `app/db/devices.py` `list_all` /
  `list_for_user` take a `Sort` and use `apply_sort`. Default stays id
  ascending.
- `npm run gen:api`.

## Tests

Each field in both orders for both lists; the device-visibility list sorts the
same way; existing default-order tests unchanged.

## Review focus

The per-device visibility query still filters correctly with the new order.
