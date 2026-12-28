# BoopBox — Design: Mixes

Planning doc for turning mappings into mixes: renamed everywhere, owned by a
user, private unless shared, and copyable. Builds on
[data_design.md](data_design.md) (Mixes, Tags seen, Permissions), which
describes the shipped result. Tasks are in
[ui_tasks/summary.md](ui_tasks/summary.md), 38 onward.

## Table of contents

- [Scope](#scope)
- [Decisions](#decisions)
- [Rename](#rename)
- [Ownership and sharing](#ownership-and-sharing)
- [Boxes on a mix](#boxes-on-a-mix)
- [Copying](#copying)
- [Permissions](#permissions)
- [Schema](#schema)
- [Endpoints](#endpoints)
- [Screens](#screens)
- [Left out](#left-out)

## Scope

In:

- "Mapping" becomes "mix" in the UI, the API, the code, the database and the
  docs.
- Each mix has an owner and a `public` flag, off by default.
- Only the owner and the server owner edit a mix. Everyone can see public
  mixes, and copy them with the permission to make mixes.
- The server owner sees and edits every mix and can change a mix's owner.
- The Tags screen becomes the server owner's only.

Out: see [Left out](#left-out).

## Decisions

| Question | Decision |
|----------|----------|
| Name | Mix. "Playlist" is taken by Jellyfin playlists, which are entries; "boop" is the tap. |
| Rename scope | Everything: UI, API paths, code, tables, permission id, docs. |
| Slugs | Stay globally unique. A copy gets its own slug, so it needs its own tag. |
| Server owner | Sees and edits every mix, and can change any mix's owner. |
| Deleted user | Their mixes move to the server owner and keep playing. |
| Boxes | You add or remove only boxes you can see. Boxes someone else added stay. |
| Deleting | Not while the mix lists boxes you can't see. An all-boxes mix doesn't count. |
| Copying boxes | The box list is copied, minus boxes the copier can't see. |
| Write to tag | Allowed for any mix you can see, with `device.control` on the box. |
| Who sees mixes | Every logged-in user sees public mixes. Making or editing one needs `mixes.edit`. |
| Tags screen | The server owner's only, with no permission to grant. |

## Rename

- **UI:** "Mappings" becomes "Mixes" in the nav, page titles, buttons, hints
  and errors. Routes move to `/mixes` and `/mixes/:id`. `/mappings` is gone
  and shows Not found like any other unknown path.
- **API:** `/api/mappings…` becomes `/api/mixes…`, with `mix_id` path
  parameters and `Mix*` schema names. On the tags API, `mapping` becomes `mix`
  and the `mapped` filter becomes `has_mix`. No aliases for the old paths: the UI is
  the only client and ships with the server.
- **Code:** `app/mappings.py`, `app/db/mappings.py`, the routes, `playback.py`,
  the MQTT handler and the tests use "mix" throughout. UI files move to
  `features/mixes/` with `Mix*` component names.
- **Database:** `mappings`, `mapping_devices` and `mapping_entries` become
  `mixes`, `mix_devices` and `mix_entries`. Every `mapping_id` column becomes
  `mix_id`, including in `playback_progress` and `boops`. Indexes are renamed
  to match.
- **Permission:** `mappings.edit` becomes `mixes.edit`.
- **Wire text:** the `unknown_tag` message becomes "no mix for the booped
  tag". The code is unchanged, and the box ignores the message.
- **Log lines** that say `mapping %d` say `mix %d`.

## Ownership and sharing

- **Owner.** `owner_id` on each mix: the creator, or whoever it was handed to.
- **Public.** `public`, off by default, set by whoever can edit the mix.
  Public means other users can see and copy it. It doesn't affect playback.
- **Playback ignores both.** A tag plays its mix on every box in the mix's box
  scope, whoever owns it and whether or not it's public. The tag is a physical
  object, so whoever holds it can play it.

Who can do what:

| | Owner | Server owner | Other users |
|---|---|---|---|
| See a private mix | yes | yes | no, 404 |
| See a public mix | yes | yes | yes |
| Edit, check entries, set public | yes, with `mixes.edit` | yes | no, 403 |
| Delete | yes, with `mixes.edit`, unless it's on boxes the owner can't see | yes | no, 403 |
| Copy | Duplicate, with `mixes.edit` | yes | public only, with `mixes.edit` |
| Write to tag | with `device.control` on the box | yes | public only, with `device.control` on the box |
| Change owner | no | yes | no |

- **Private is 404 to others**, so a private mix's id doesn't reveal it
  exists. A public mix someone can't edit is 403 on the write routes.
- **Owner without `mixes.edit`.** Losing `mixes.edit` makes your own mixes
  read-only to you. They still play and stay yours.
- **Changing the owner** is a server-owner action. The new owner is any live,
  enabled user. The box list and `public` stay as they are.
- **Deleting a user** moves their mixes to the server owner in the same
  transaction, as a fifth step of the delete flow in data_design.md. Disabling
  a user leaves ownership alone.

## Boxes on a mix

A mix's box scope (`all_devices` and `mix_devices`) works as today, with one
rule added: **you add or remove only boxes you can see** (`device.view` on the
box or everywhere). The server owner sees every box.

- **Reading.** The detail lists only the boxes you can see, plus
  `hidden_device_count` for the rest. The drawer says "Also plays on 1 box you
  can't see."
- **Saving.** The body's `device_ids` is the set of visible boxes you want.
  A box in it that you can't see is rejected on `device_ids.N` with the same
  "is not a box" as an unknown id, so the answer doesn't reveal it exists.
  Boxes already on the mix that you can't see are kept.
- **All boxes.** Anyone who can edit the mix can switch between all boxes and
  a chosen list. Switching to a list keeps the hidden boxes that were on it.
- **Deleting.** A mix whose list has boxes you can't see
  (`hidden_device_count` above 0) can't be deleted by you: deleting it would
  stop those boxes playing the tag. The server answers `mix_in_use` (409).
  Someone who can see those boxes, or the server owner, can delete it, or
  remove the boxes first. An all-boxes mix doesn't count its boxes this way.

## Copying

`POST /api/mixes/{mix_id}/copy` makes a new mix. On your own mix the UI calls
it **Duplicate**, and on anyone else's **Copy**; the route is the same.

- Owned by you, private.
- Copying keeps the name. Duplicating names it "{name} copy", with the name
  shortened so the whole fits in 100 characters.
- The same `play_order` and `play_type`.
- The live entries in order, with their titles and health, whatever their
  source's state.
- The same `all_devices`. With a list, only the boxes you can see.
- A new slug proposed from the new name, as for a new mix without a slug.
- No playback progress.

The copy has no link to the original. The UI opens the copy and offers Write to
tag, since it needs its own tag.

## Permissions

| id | scope | description |
|----|-------|-------------|
| `mixes.edit` | global | create mixes, and edit, copy and delete your own |

- `mappings.edit` is renamed to `mixes.edit`.
- Seeing mixes needs no permission.
- The Tags screen is the server owner's only, with no permission to grant, so
  a tag can name any mix without revealing a private one.

## Schema

No migrations: nothing is deployed, so `tables.py` changes in place and the
schema stays at version 2. Existing development databases are recreated.

The rename changes table, column and index names. Ownership gives `mixes` two
columns:

```sql
CREATE TABLE mixes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    slug        TEXT NOT NULL CHECK (...),       -- as before
    name        TEXT NOT NULL CHECK (...),       -- as before
    owner_id    INTEGER NOT NULL REFERENCES users(id),
    public      INTEGER NOT NULL DEFAULT 0 CHECK (public IN (0, 1)),
    all_devices INTEGER NOT NULL DEFAULT 1,
    play_order  TEXT NOT NULL DEFAULT 'random' CHECK (...),
    play_type   TEXT NOT NULL DEFAULT 'one' CHECK (...),
    created_at  TEXT NOT NULL,
    created_by  INTEGER REFERENCES users(id),
    updated_at  TEXT NOT NULL,
    updated_by  INTEGER REFERENCES users(id)
);

CREATE UNIQUE INDEX mixes_slug ON mixes (slug);
CREATE INDEX mixes_owner ON mixes (owner_id);
CREATE INDEX mixes_public ON mixes (public) WHERE public = 1;
```

## Endpoints

Changes beyond the rename:

- `GET /api/mixes`: any logged-in user. A new `show` parameter:
  - `mine`: your own mixes. The default.
  - `shared`: public mixes owned by others.
  - `all`: every mix. Server owner only, otherwise 403.

  The existing search, sort and needs-attention filter apply, and `sort=owner`
  sorts by the owner's name. Results are ordered by id unless sorted.
- **Items and detail** gain `owner` (`{id, display_name}`) and `public`. The
  detail also gains `can_edit` and `hidden_device_count`. `device_count`
  counts only the boxes the caller can see.
- `GET /api/mixes/{id}`: any logged-in user who can see it, else 404.
- `POST /api/mixes`: `mixes.edit`. The creator is the owner.
- `PUT /api/mixes/{id}`: the body gains a required `public`. The box rules
  above apply.
- `DELETE` and `POST …/check`: owner with `mixes.edit`, or the server owner.
  `DELETE` is `mix_in_use` (409) while the mix lists boxes the caller can't
  see.
- `POST /api/mixes/{id}/copy`: `mixes.edit` and can see it. Returns the new
  mix's detail, 201.
- `PUT /api/mixes/{id}/owner`, body `{user_id}`: server owner only. A user who
  isn't live and enabled is `invalid_request` on `user_id`. A change bumps
  `updated_at`, as does moving a deleted user's mixes, so an editor open on
  the old state gets a conflict.
- `POST /api/mixes/{id}/write-tag`: can see it, and `device.control` on the
  box. No longer needs `mixes.edit`.
- `GET /api/tags` and `GET /api/tags/{id}`: server owner only, 403 for anyone
  else, instead of `mappings.edit`. A tag's mix shows its id and name whatever
  its owner.

## Screens

### Mixes list

- In the nav for every logged-in user.
- A segmented control labeled Show: **Mine**, **Shared**, and **All** for the
  server owner. It goes in the URL as `?show=`, left out at the default. The
  default is Mine for users with `mixes.edit`, and Shared otherwise. An
  unknown value, or `all` for anyone else, falls back to the default.
- Columns as today, plus a sortable **Owner** on Shared and All, and a
  **Public** badge after the name on Mine and All.
- Empty states: Mine says "No mixes yet. Add one to choose what a tag plays.",
  or "You have no mixes." without `mixes.edit`; Shared says "No one has
  shared a mix yet."; All says "No mixes yet."
- "Add mix" needs `mixes.edit`.
- With `mixes.edit`, each row ends in a copy action, "Duplicate {name}" on
  your own mix and "Copy {name}" on others'. It opens the copy as the drawer's
  button does. `ResponsiveList`'s `rowActions` keeps it out of the row link.

### Mix drawer

- **Sections** in this order: Details, Entries, Playback, Boxes, then Save and
  Discard, then the danger zone.
- **Details** is a two-column grid from the `sm` breakpoint up: Name and Slug,
  then Owner and Public, with Write to tag across the full width below.
  Playback puts Play order and Play type side by side the same way.
- **Editable** (`can_edit`): as today, plus:
  - a **Public** switch in Details, with the hint "Other users can see and
    copy it."
  - the boxes field lists only boxes you can see, with "Also plays on N boxes
    you can't see." under it when there are any.
  - for the server owner, an **Owner** field in Details: a select of users
    who aren't disabled, loaded when it opens, and a Change owner button. It's
    its own request, outside the draft, and waits for unsaved changes with
    "Save your changes first."
  - **Delete** is disabled while the mix plays on boxes you can't see, with
    the hint "It also plays on boxes you can't see."
- **Read-only** otherwise: the same sections with values as text (Name,
  Public yes or no, Play order, Play type, the box names), and no Save,
  Discard or danger zone. The entries list has no reorder, remove or replace
  controls, and no Add or Check entries. Details names the owner when the mix
  isn't yours.
- **Copy** button in the drawer header right after the name, with
  `mixes.edit`, labeled **Duplicate** on your own mix. It waits for unsaved
  changes. It creates the copy, opens it, and shows "Copied. Write it to a tag
  to play it." ("Duplicated. …" for your own) with the Write to tag control
  focused.
- **Write to tag** as today, for anyone with `device.control` on a box.

### Tags

- The server owner's only, in the nav and the route; anyone else gets No
  permission at `/tags`.
- "Set up" and "Open mix" work as before, since the server owner can do
  both on any mix.

### Permissions editor

- "Edit tag mappings" becomes **"Make mixes"**, "Create mixes, and edit, copy
  and delete your own."

## Left out

- **One tag, different mixes per box or per user.** Slugs stay global, so
  sharing a tag means sharing its mix.
- **Following a shared mix** so a copy picks up later changes.
- **Sharing with chosen users** instead of everyone.
- **Editors besides the owner**, such as a co-owner or a family group.
- **Mix history**: who changed what, beyond `updated_by`.
