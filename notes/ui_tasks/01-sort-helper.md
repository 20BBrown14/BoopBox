# 01 — Sort helper and repository ordering

Step 1 (Sorting) · Depends on: — · Size: S

## Goal

One reusable way for list endpoints to accept `sort` and `order`, per
ui_design.md "List sorting".

## Changes

- `app/routes/api/sorting.py`:
  - `Sort(field: str, descending: bool)`.
  - `sort_params(name, fields)` builds a `StrEnum` called `name` from `fields`
    and returns a FastAPI dependency taking `sort: <enum> = "id"` and
    `order: SortOrder = "asc"`. The enum names are what OpenAPI and the
    generated types show (`TagSort`, and one shared `SortOrder`). `fields`
    must include `id`.
- `app/db/sorting.py`: `apply_sort(stmt, sort, columns, id_column)`. Orders by
  `columns[sort.field]` with `nulls_last()`, then `id_column` in the same
  direction.
- Text columns are passed in already wrapped in `lower()` by the caller.

## Tests

Every field in both orders on a throwaway table; NULLs last both ways; ties
broken by id; an unknown `sort` is 422 mapped to `invalid_request` on `sort`;
the enum appears by name in the OpenAPI schema.

## Review focus

Stable paging under ties; the dependency shape every later list reuses.
