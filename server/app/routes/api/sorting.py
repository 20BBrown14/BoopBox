"""Sort query params shared by the list endpoints.

Each endpoint builds its own field enum (`sort_params("TagSort", [...])`) so
the OpenAPI schema, and the generated frontend types, only allow its fields.
"""

from collections.abc import Callable, Sequence
from enum import StrEnum

from app.db.sorting import Sort


class SortOrder(StrEnum):
    asc = "asc"
    desc = "desc"


def sort_params(name: str, fields: Sequence[str]) -> Callable[..., Sort]:
    if "id" not in fields:
        raise ValueError(f"{name} must include 'id', the default sort")
    field_enum = StrEnum(name, {field: field for field in fields})
    default_field = field_enum("id")

    def dependency(
        sort: field_enum = default_field,
        order: SortOrder = SortOrder.asc,
    ) -> Sort:
        return Sort(field=sort.value, descending=order is SortOrder.desc)

    return dependency
