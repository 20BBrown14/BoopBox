# 27 — Tags repository and routes

Step 5 (Tags) · Depends on: 01 · Size: M

## Goal

`GET /api/tags` and `GET /api/tags/{id}` from ui_design.md "Tags".

## Changes

- `app/db/tags.py`: `list_tags(conn, sort, mapped, limit, offset)`,
  `count_tags`, `get`. Left join `mappings` on
  `lower(trim(last_slug)) = slug`. Sort columns `id`, `first_seen_at`,
  `last_seen_at`, `last_slug` (`lower()`).
- `slug_valid` computed in Python with `slug_problem` from task 16;
  `rewritten` in SQL.
- `app/routes/api/tags.py`, `mappings.edit`; `TagOut`, `TagPage`, `TagSort`.
- Mount; `npm run gen:api`.

## Tests

Mapped filter both ways; case and whitespace in `last_slug` still match;
empty and non-BoopBox slugs; each sort; permission.

## Review focus

The join can't match more than one mapping, since slugs are unique.
