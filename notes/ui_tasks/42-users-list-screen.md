# 42 — Users list screen

Step 6 (Users and invites) · Depends on: 38, 39, 41, 19 · Size: S

## Goal

`/users`: everyone, with their status at a glance, and a way to add one.

## Changes

- `RequirePermission("users.manage")`.
- Columns through `ResponsiveList`: name (primary, with an owner badge), login
  (username or provider label), status badge (active, pending, disabled),
  locked icon, last login (`Timestamp`).
- "Add user" opens a modal form: display name (1–64), email (optional, one
  `@`). On success it opens the new user in the user panel (task 43).
- New namespace `src/locales/en/users.json`.
- The list is paginated (task 28). A Mantine `Pagination` below it, shown when
  `total > limit`. The page number lives in the URL (`?page=2`), so back,
  forward and shared links keep it.

## Tests

Rows render with the right badges; create flow opens the user; a server `field` error
lands on the form; the page is hidden without the permission; moving to page 2
requests `offset = limit` and updates `?page`.
