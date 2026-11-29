# 43 — User detail: panel and profile
Step 6 (Users and invites) · Depends on: 42 · Size: S
## Goal
A user's details in a panel that slides up over the users list, and the
editable profile section.
## Changes
- `BottomPanel`: a non-modal panel over the bottom ~60% of the page, with a
  slide-up transition, a close button and Escape. No overlay, focus trap or
  scroll lock, so the list above stays usable.
- The open user lives in router state on `/users`, not in the URL. Opening,
  switching and closing add no history entries. Clicking another row while open
  switches to that user.
- `/users/:id` stays a shareable link: it is replaced by `/users` with that user
  open. Rows remain real links, so Ctrl/middle-click opens a new tab.
- The panel opens once the user has loaded. An unknown or invalid id goes to
  `/users` with nothing open.
- Header: name, owner badge, status badge.
- Sections in order: Profile, Login & invite (task 44), Permissions (task 50),
  Danger zone (task 45). Sections are added by their own task.
- Profile form: display name and email; Save is enabled only when a cleaned
  value differs from the server's, and sends only those fields.
## Tests
Row click opens without changing the URL; another row switches; close and
Escape; `/users/:id` redirects and opens; an unknown id opens nothing; Save
sends only changed fields; clearing email sends `null`.
