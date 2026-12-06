"""Media source routes. Reads need `sources.manage` or `mappings.edit`, since
the mappings editor lists sources; writes need `sources.manage`. The
credential is write-only: no response carries it."""

import logging
from contextlib import contextmanager
from dataclasses import asdict

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field

from app.auth import require_any_permission, require_permission
from app.db import sources
from app.db.sorting import Sort
from app.db.timestamps import timestamp
from app.db.users import AuthUser
from app.errors import ApiError, ErrorCode
from app.routes.api.pagination import Page, PageParams, page_params
from app.routes.api.sorting import sort_params
from app.sources import SourceType, source_type, validate_settings
from app.sources.registry import encode_settings
from app.sources.urls import BaseUrlProblem, normalize_base_url
from app.types.source import SourceError
from app.validation import clean, length_problem, require, single_line_problem

log = logging.getLogger(__name__)

NAME_MAX = 64
SECRET_MAX = 1024

_require_read = require_any_permission("sources.manage", "mappings.edit")
_require_manage = require_permission("sources.manage")
_sort = sort_params("SourceSort", ["id", "name"])

router = APIRouter()


class SourceOut(BaseModel):
    id: int
    type: str
    name: str
    base_url: str
    settings: dict[str, str]
    enabled: bool
    secret_set: bool
    entry_count: int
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


def _out(source: sources.SourceSummary) -> SourceOut:
    return SourceOut(**asdict(source))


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
    return SourcePage(
        items=[_out(row) for row in rows],
        total=total,
        limit=page.limit,
        offset=page.offset,
    )


@router.get("/sources/{source_id}", dependencies=[Depends(_require_read)])
async def get_source(request: Request, source_id: int) -> SourceOut:
    async with request.app.state.db.read() as conn:
        return _out(await _summary(conn, source_id))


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
        return _out(await _summary(conn, source_id))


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
            settings = encode_settings(
                validate_settings(_type_of(current), body.settings)
            )
        if base_url is not None and base_url != current.base_url and secret is None:
            require("is required when the URL changes", "secret")
        changes = sources.SourceChanges(
            name=name,
            base_url=base_url,
            settings=settings,
            enabled=body.enabled if "enabled" in sent else None,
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
        return _out(await _summary(conn, source_id))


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
    return Response(status_code=204)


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
