"""Media source routes. Reads need `sources.manage` or `mappings.edit`, since
the mappings editor lists sources; writes need `sources.manage`; browsing a
source's library needs `mappings.edit`. The credential is write-only: no
response carries it."""

import logging
from contextlib import contextmanager
from dataclasses import asdict
from typing import Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field

from app.auth import require_any_permission, require_permission
from app.db import source_seeds, sources
from app.db.sorting import Sort
from app.db.timestamps import timestamp
from app.db.users import AuthUser
from app.errors import ApiError, ErrorCode
from app.routes.api.pagination import Page, PageParams, page_params
from app.routes.api.sorting import sort_params
from app.sources import SourceType, source_type, validate_settings
from app.sources.registry import encode_settings
from app.sources.urls import BaseUrlProblem, normalize_base_url
from app.types.source import BrowsePage, NodeKind, NodeType, SourceError
from app.validation import clean, length_problem, require, single_line_problem

log = logging.getLogger(__name__)

NAME_MAX = 64
SECRET_MAX = 1024
PARENT_MAX = 256
SEARCH_MAX = 100

_require_read = require_any_permission("sources.manage", "mappings.edit")
_require_manage = require_permission("sources.manage")
_require_edit = require_permission("mappings.edit")
_sort = sort_params("SourceSort", ["id", "name"])

router = APIRouter()


class SeedOut(BaseModel):
    state: Literal["running", "done", "failed"]
    started_at: str
    finished_at: str | None
    items_done: int
    items_total: int | None
    # Set while a throttled server has asked BoopBox to wait.
    retry_at: str | None
    error: ErrorCode | None


class SourceOut(BaseModel):
    id: int
    type: str
    name: str
    base_url: str
    settings: dict[str, str]
    enabled: bool
    secret_set: bool
    entry_count: int
    seed: SeedOut | None
    created_at: str
    updated_at: str


class SourcePage(Page[SourceOut]):
    pass


class SourceCreate(BaseModel):
    type: str
    name: str
    base_url: str
    settings: dict[str, str] = Field(default_factory=dict)
    secret: str | None = None


class SourceUpdate(BaseModel):
    # Absent leaves a field alone. `settings` replaces the whole object.
    # `secret` is required when `base_url` changes.
    name: str = Field(default=None)
    base_url: str = Field(default=None)
    settings: dict[str, str] = Field(default=None)
    enabled: bool = Field(default=None)
    secret: str = Field(default=None)


class SecretIn(BaseModel):
    secret: str


class CheckOut(BaseModel):
    ok: bool
    code: ErrorCode | None


def _out(source: sources.SourceSummary, seed: source_seeds.Seed | None) -> SourceOut:
    return SourceOut(**asdict(source), seed=None if seed is None else _seed_out(seed))


def _seed_out(seed: source_seeds.Seed) -> SeedOut:
    return SeedOut(
        state=seed.state,
        started_at=seed.started_at,
        finished_at=seed.finished_at,
        items_done=seed.items_done,
        items_total=seed.items_total,
        retry_at=seed.retry_at,
        error=seed.error,
    )


async def _detail(conn, source_id: int) -> SourceOut:
    source = await _summary(conn, source_id)
    return _out(source, await source_seeds.get(conn, source_id))


async def _summary(conn, source_id: int) -> sources.SourceSummary:
    source = await sources.get_summary(conn, source_id)
    if source is None:
        raise ApiError(ErrorCode.not_found)
    return source


def _name(raw: str) -> str:
    value = clean(raw)
    require(single_line_problem(value) or length_problem(value, 1, NAME_MAX), "name")
    return value


def _base_url(raw: str) -> str:
    try:
        return normalize_base_url(raw)
    except BaseUrlProblem as problem:
        raise ApiError(
            ErrorCode.invalid_request, str(problem), field="base_url"
        ) from None


def _secret(raw: str | None) -> str | None:
    """Trimmed, or None for blank. Pasted keys often carry stray whitespace."""
    value = (raw or "").strip()
    if value == "":
        return None
    require(
        single_line_problem(value) or length_problem(value, 1, SECRET_MAX), "secret"
    )
    return value


@contextmanager
def _conflicts():
    try:
        yield
    except sources.NameTaken:
        raise ApiError(ErrorCode.conflict, "name is taken", field="name") from None
    except sources.EndpointTaken:
        raise ApiError(
            ErrorCode.conflict,
            "another source of this type uses this URL",
            field="base_url",
        ) from None


@router.get("/sources", dependencies=[Depends(_require_read)])
async def list_sources(
    request: Request,
    page: PageParams = Depends(page_params),  # noqa: B008
    sort: Sort = Depends(_sort),  # noqa: B008
) -> SourcePage:
    async with request.app.state.db.read() as conn:
        total = await sources.count_sources(conn)
        rows = await sources.list_sources(
            conn, limit=page.limit, offset=page.offset, sort=sort
        )
        seeds = await source_seeds.get_many(conn, [row.id for row in rows])
    return SourcePage(
        items=[_out(row, seeds.get(row.id)) for row in rows],
        total=total,
        limit=page.limit,
        offset=page.offset,
    )


@router.get("/sources/{source_id}", dependencies=[Depends(_require_read)])
async def get_source(request: Request, source_id: int) -> SourceOut:
    async with request.app.state.db.read() as conn:
        return await _detail(conn, source_id)


@router.post("/sources", status_code=201)
async def create_source(
    request: Request,
    body: SourceCreate,
    actor: AuthUser = Depends(_require_manage),  # noqa: B008
) -> SourceOut:
    kind = source_type(body.type)
    if kind is None or not kind.selectable:
        raise ApiError(ErrorCode.invalid_request, "is not a source type", field="type")
    name = _name(body.name)
    base_url = _base_url(body.base_url)
    settings = validate_settings(kind, body.settings)
    secret = _secret(body.secret)
    if secret is None and kind.secret_required:
        require("is required", "secret")
    now = timestamp()
    registry = request.app.state.sources
    # One transaction, so a failed encrypt or write leaves no row behind.
    async with request.app.state.db.write() as conn:
        with _conflicts():
            source_id = await sources.create(
                conn,
                type=kind.name,
                name=name,
                base_url=base_url,
                settings=encode_settings(settings),
                actor=actor.id,
                now=now,
            )
        if secret is not None:
            await sources.set_secret(
                conn,
                source_id,
                registry.seal_secret(source_id, secret),
                actor=actor.id,
                now=now,
            )
    await request.app.state.seeder.request(source_id)
    async with request.app.state.db.read() as conn:
        return await _detail(conn, source_id)


@router.patch("/sources/{source_id}")
async def update_source(
    request: Request,
    source_id: int,
    body: SourceUpdate,
    actor: AuthUser = Depends(_require_manage),  # noqa: B008
) -> SourceOut:
    sent = body.model_fields_set
    name = _name(body.name) if "name" in sent else None
    base_url = _base_url(body.base_url) if "base_url" in sent else None
    secret = _secret(body.secret) if "secret" in sent else None
    now = timestamp()
    registry = request.app.state.sources
    async with request.app.state.db.write() as conn:
        current = await _summary(conn, source_id)
        settings = None
        if "settings" in sent:
            cleaned = validate_settings(_type_of(current), body.settings)
            settings = encode_settings(cleaned)
            settings_changed = cleaned != current.settings
        else:
            settings_changed = False
        url_changed = base_url is not None and base_url != current.base_url
        if url_changed and secret is None:
            require("is required when the URL changes", "secret")
        enabled = body.enabled if "enabled" in sent else None
        changes = sources.SourceChanges(
            name=name,
            base_url=base_url,
            settings=settings,
            enabled=enabled,
        )
        with _conflicts():
            await sources.update_source(conn, source_id, changes, actor.id, now)
        if secret is not None:
            await sources.set_secret(
                conn,
                source_id,
                registry.seal_secret(source_id, secret),
                actor=actor.id,
                now=now,
            )
    seeder = request.app.state.seeder
    if url_changed or settings_changed or secret is not None:
        await seeder.request(source_id)
    elif enabled is True and not current.enabled:
        await seeder.enabled(source_id)
    if enabled is False and current.enabled:
        await seeder.pause(source_id)
    async with request.app.state.db.read() as conn:
        return await _detail(conn, source_id)


def _type_of(source: sources.SourceSummary) -> SourceType:
    kind = source_type(source.type)
    if kind is None:
        raise ApiError(
            ErrorCode.invalid_request,
            "this source's type is no longer available",
            field="settings",
        )
    return kind


@router.put("/sources/{source_id}/secret", status_code=204)
async def replace_secret(
    request: Request,
    source_id: int,
    body: SecretIn,
    actor: AuthUser = Depends(_require_manage),  # noqa: B008
) -> Response:
    secret = _secret(body.secret)
    if secret is None:
        require("is required", "secret")
    async with request.app.state.db.write() as conn:
        await _summary(conn, source_id)
        await sources.set_secret(
            conn,
            source_id,
            request.app.state.sources.seal_secret(source_id, secret),
            actor=actor.id,
            now=timestamp(),
        )
    await request.app.state.seeder.request(source_id)
    return Response(status_code=204)


@router.delete("/sources/{source_id}", status_code=204)
async def delete_source(
    request: Request,
    source_id: int,
    actor: AuthUser = Depends(_require_manage),  # noqa: B008
) -> Response:
    async with request.app.state.db.write() as conn:
        if not await sources.soft_delete(conn, source_id, actor.id, timestamp()):
            raise ApiError(ErrorCode.not_found)
    await request.app.state.seeder.forget(source_id)
    return Response(status_code=204)


@router.post(
    "/sources/{source_id}/seed",
    status_code=202,
    dependencies=[Depends(_require_manage)],
)
async def reseed_source(request: Request, source_id: int) -> SourceOut:
    """Re-index: starts the seed over. The item cache is kept."""
    async with request.app.state.db.read() as conn:
        current = await _summary(conn, source_id)
    if not current.enabled:
        raise ApiError(ErrorCode.conflict, "the source is disabled")
    await request.app.state.seeder.request(source_id)
    async with request.app.state.db.read() as conn:
        return await _detail(conn, source_id)


@router.post("/sources/{source_id}/check", dependencies=[Depends(_require_manage)])
async def check_source(request: Request, source_id: int) -> CheckOut:
    """Works on a disabled source too. Upstream detail stays in the log."""
    async with request.app.state.db.read() as conn:
        await _summary(conn, source_id)
    try:
        await request.app.state.sources.check(source_id)
    except SourceError as err:
        log.info("source %s check failed: %s", source_id, err.log_detail)
        return CheckOut(ok=False, code=err.code)
    return CheckOut(ok=True, code=None)


# Browsing


class BrowseNodeOut(BaseModel):
    id: str
    title: str
    subtitle: str | None
    type: NodeType
    # What adding the node creates; null for nodes that can only be browsed.
    kind: NodeKind | None
    browsable: bool


class BrowsePageOut(BaseModel):
    items: list[BrowseNodeOut]
    # The offset to ask for next, or null at the end. It can be past
    # offset + len(items) when the source dropped nodes it can't play.
    next_offset: int | None
    # More matches exist than the source can return.
    truncated: bool


def _browse_page(page: BrowsePage) -> BrowsePageOut:
    return BrowsePageOut(
        items=[BrowseNodeOut(**asdict(node)) for node in page.items],
        next_offset=page.next_offset,
        truncated=page.truncated,
    )


def _parent(raw: str) -> str:
    require(single_line_problem(raw) or length_problem(raw, 1, PARENT_MAX), "parent")
    return raw


def _search(raw: str) -> str:
    value = clean(raw)
    require(
        single_line_problem(value) or length_problem(value, 1, SEARCH_MAX), "search"
    )
    return value


@router.get("/sources/{source_id}/items", dependencies=[Depends(_require_edit)])
async def browse_source(
    request: Request,
    source_id: int,
    parent: str | None = None,
    search: str | None = None,
    page: PageParams = Depends(page_params),  # noqa: B008
) -> BrowsePageOut:
    """Roots without `parent` or `search`; one of them otherwise. Roots come
    back in one page and ignore `limit` and `offset`."""
    if parent is not None and search is not None:
        require("can't be combined with parent", "search")
    parent = None if parent is None else _parent(parent)
    search = None if search is None else _search(search)
    async with request.app.state.db.read() as conn:
        await _summary(conn, source_id)
    try:
        source = await request.app.state.sources.get(source_id)
        if parent is not None:
            result = await source.children(parent, page.limit, page.offset)
        elif search is not None:
            result = await source.search(search, page.limit, page.offset)
        else:
            result = BrowsePage(items=tuple(await source.roots()))
    except SourceError as err:
        log.warning("source %s browse failed: %s", source_id, err.log_detail)
        raise ApiError(err.code) from None
    return _browse_page(result)
