from collections.abc import Mapping
from dataclasses import dataclass

from sqlalchemy import ColumnElement, Select, asc, desc


@dataclass(frozen=True)
class Sort:
    field: str = "id"
    descending: bool = False


def apply_sort(
    stmt: Select,
    sort: Sort,
    columns: Mapping[str, ColumnElement],
    id_column: ColumnElement,
) -> Select:
    """Order by `columns[sort.field]` with NULLs last in either direction, then
    by id in the same direction so pages stay stable when values tie. `id`
    needs no entry in `columns`."""
    direction = desc if sort.descending else asc
    if sort.field == "id":
        return stmt.order_by(direction(id_column))
    return stmt.order_by(
        direction(columns[sort.field]).nulls_last(), direction(id_column)
    )
