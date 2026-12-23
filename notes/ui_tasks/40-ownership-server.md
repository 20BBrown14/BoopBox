# 40 — Mix ownership, sharing and `tags.view`: server

Step 8 · Depends on: 38 · Size: L

## Goal

Mixes have an owner and a public flag, and the routes enforce who sees and
edits what. See
[mixes_design.md](../mixes_design.md#ownership-and-sharing).

## Changes

- Migration to schema version 4: rebuild `mixes` with `owner_id` and `public`,
  fill `owner_id`, add `tags.view` and grant it to `mixes.edit` holders.
- `CATALOG`: `mixes.edit` "create mixes, and edit, copy and delete your own";
  `tags.view` "see the tags boxes have read".
- Repository: list by `show` (`mine`, `shared`, `all`), owner on items and
  detail, `set_owner`, and moving a deleted user's mixes to the server owner
  in `delete_user`.
- Routes: visibility (404 for a private mix you can't see), edit rights (403),
  `show=all` for the server owner only, `public` in the save body,
  `can_edit` and `owner` in the output, `PUT …/owner`.
- Box rules: only visible boxes in the detail plus `hidden_device_count`; a
  save rejects invisible boxes on `devices` and keeps the hidden ones; a delete
  with hidden boxes is `mix_in_use` (409), a new `ErrorCode` in `HTTP_STATUS`
  and the UI's `errors` namespace.
- Write to tag: can see the mix and `device.control` on the box.
- Tags routes: `tags.view`.

## Tests

Each row of the access table in the design, for owner, server owner and other
users, private and public. `show` filters. Box rules: hidden boxes kept on
save, an invisible box rejected, the count. Delete refused with hidden boxes,
allowed for the server owner and once they're removed. Owner change and its
checks.
Deleting a user moves their mixes. The migration from version 3.

## Review focus

That nothing about a private mix reaches another user through the list, the
detail or the error codes. The Tags screen naming a private mix to `tags.view`
holders is intended.
