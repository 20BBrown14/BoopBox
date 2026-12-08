"""Tag routes, for setting up mappings from tags boxes have read. Both need
`mappings.edit`. Device ids come without names; the UI names the boxes the
user can see."""

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel

from app.auth import require_permission
from app.db import tags
from app.db.sorting import Sort
from app.db.tags import TagRow
from app.errors import ApiError, ErrorCode
from app.mappings import normalize_slug, slug_problem
from app.routes.api.pagination import Page, PageParams, page_params
from app.routes.api.sorting import sort_params

_require_edit = require_permission("mappings.edit")
_sort = sort_params("TagSort", ["id", "first_seen_at", "last_seen_at", "last_slug"])

router = APIRouter()


class TagMapping(BaseModel):
    id: int
    name: str


class TagOut(BaseModel):
    id: int
    uid: str
    first_seen_at: str
    first_seen_device_id: str
    first_slug: str
    last_seen_at: str
    last_seen_device_id: str
    last_slug: str
    # The slug changed since the tag was first seen.
    rewritten: bool
    # The normalized last slug could be a mapping's slug.
    slug_valid: bool
    mapping: TagMapping | None


class TagPage(Page[TagOut]):
    pass


def _out(row: TagRow) -> TagOut:
    mapping = (
        None
        if row.mapping_id is None
        else TagMapping(id=row.mapping_id, name=row.mapping_name)
    )
    return TagOut(
        id=row.id,
        uid=row.uid,
        first_seen_at=row.first_seen_at,
        first_seen_device_id=row.first_seen_device_id,
        first_slug=row.first_slug,
        last_seen_at=row.last_seen_at,
        last_seen_device_id=row.last_seen_device_id,
        last_slug=row.last_slug,
        rewritten=row.rewritten,
        slug_valid=slug_problem(normalize_slug(row.last_slug)) is None,
        mapping=mapping,
    )


@router.get("/tags", dependencies=[Depends(_require_edit)])
async def list_tags(
    request: Request,
    page: PageParams = Depends(page_params),  # noqa: B008
    sort: Sort = Depends(_sort),  # noqa: B008
    mapped: bool | None = None,
) -> TagPage:
    """`mapped=false` includes tags whose slug isn't a BoopBox slug."""
    async with request.app.state.db.read() as conn:
        total = await tags.count_tags(conn, mapped=mapped)
        rows = await tags.list_tags(
            conn, sort=sort, mapped=mapped, limit=page.limit, offset=page.offset
        )
    return TagPage(
        items=[_out(row) for row in rows],
        total=total,
        limit=page.limit,
        offset=page.offset,
    )


@router.get("/tags/{tag_id}", dependencies=[Depends(_require_edit)])
async def get_tag(request: Request, tag_id: int) -> TagOut:
    async with request.app.state.db.read() as conn:
        row = await tags.get(conn, tag_id)
    if row is None:
        raise ApiError(ErrorCode.not_found)
    return _out(row)
