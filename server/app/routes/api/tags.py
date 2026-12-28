"""Tag routes, for setting up mixes from tags boxes have read. Both are the
server owner's only, so a tag can name any mix. Device ids come without names;
the UI names the boxes."""

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel

from app.auth import require_user
from app.db import tags
from app.db.sorting import Sort
from app.db.tags import TagRow
from app.db.users import AuthUser
from app.errors import ApiError, ErrorCode
from app.mixes import normalize_slug, slug_problem
from app.routes.api.pagination import Page, PageParams, page_params
from app.routes.api.sorting import sort_params


async def _require_view(user: AuthUser = Depends(require_user)) -> AuthUser:  # noqa: B008
    if not user.is_owner:
        raise ApiError(ErrorCode.forbidden)
    return user


_sort = sort_params("TagSort", ["id", "first_seen_at", "last_seen_at", "last_slug"])

router = APIRouter()


class TagMix(BaseModel):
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
    # The normalized last slug could be a mix's slug.
    slug_valid: bool
    mix: TagMix | None


class TagPage(Page[TagOut]):
    pass


def _out(row: TagRow) -> TagOut:
    mix = None if row.mix_id is None else TagMix(id=row.mix_id, name=row.mix_name)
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
        mix=mix,
    )


@router.get("/tags", dependencies=[Depends(_require_view)])
async def list_tags(
    request: Request,
    page: PageParams = Depends(page_params),  # noqa: B008
    sort: Sort = Depends(_sort),  # noqa: B008
    has_mix: bool | None = None,
) -> TagPage:
    """`has_mix=false` includes tags whose slug isn't a BoopBox slug."""
    async with request.app.state.db.read() as conn:
        total = await tags.count_tags(conn, has_mix=has_mix)
        rows = await tags.list_tags(
            conn, sort=sort, has_mix=has_mix, limit=page.limit, offset=page.offset
        )
    return TagPage(
        items=[_out(row) for row in rows],
        total=total,
        limit=page.limit,
        offset=page.offset,
    )


@router.get("/tags/{tag_id}", dependencies=[Depends(_require_view)])
async def get_tag(request: Request, tag_id: int) -> TagOut:
    async with request.app.state.db.read() as conn:
        row = await tags.get(conn, tag_id)
    if row is None:
        raise ApiError(ErrorCode.not_found)
    return _out(row)
