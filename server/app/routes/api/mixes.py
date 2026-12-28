"""Mix routes. Any logged-in user sees their own mixes and public ones; the
server owner sees every mix. Making a mix needs `mixes.edit`, and so does
changing one, which only its owner and the server owner may do. Another
user's private mix is not found. Writing a tag also needs `device.control` on
the box. Boxes the caller can't see are left off a mix's box list and kept on
save."""

import asyncio
import logging
from dataclasses import asdict
from typing import Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field

from app.auth import require_permission, require_user
from app.db import devices, mixes, users
from app.db.mixes import CheckResult, EntryDetail, EntryDraft, MixAccess, MixDraft, Show
from app.db.sorting import Sort
from app.db.timestamps import timestamp
from app.db.users import AuthUser
from app.errors import ApiError, ErrorCode
from app.mixes import normalize_slug, propose_slug, slug_problem, with_suffix
from app.mqtt import MqttNotConnected
from app.permissions import can
from app.routes.api.pagination import Page, PageParams, page_params
from app.routes.api.sorting import sort_params
from app.types.source import SourceError
from app.validation import (
    clean,
    length_problem,
    one_line,
    require,
    single_line_problem,
)

log = logging.getLogger(__name__)

NAME_MAX = 100
SEARCH_MAX = 100
ITEM_MAX = 256
TITLE_MAX = 256
ENTRIES_MAX = 999
# Suffixed tries after the plain proposal. Six random characters make even one
# collision unlikely, so running out means something else is wrong.
SUFFIX_ATTEMPTS = 10
DUPLICATE_SUFFIX = " copy"

_require_edit = require_permission("mixes.edit")
_sort = sort_params("MixSort", ["id", "name", "slug", "updated_at", "owner"])

router = APIRouter()

PlayOrder = Literal["sequential", "random"]
PlayType = Literal["one", "all", "all_repeat"]
EntryKind = Literal["item", "collection"]
EntryStatus = Literal["unknown", "ok", "missing"]


class MixOwner(BaseModel):
    id: int
    display_name: str


class MixOut(BaseModel):
    id: int
    slug: str
    name: str
    owner: MixOwner
    # Other users can see and copy it.
    public: bool
    all_devices: bool
    # Live boxes on the list that the caller can see; ignored while
    # all_devices is true.
    device_count: int
    play_order: PlayOrder
    play_type: PlayType
    entry_count: int
    missing_count: int
    # Live entries whose source is deleted or disabled.
    unusable_count: int
    updated_at: str


class MixPage(Page[MixOut]):
    pass


class EntryOut(BaseModel):
    id: int
    source_id: int
    # Null when the source is deleted.
    source_name: str | None
    source_usable: bool
    item: str
    kind: EntryKind
    title: str | None
    status: EntryStatus
    status_checked_at: str | None


class MixDetail(MixOut):
    # Only the boxes the caller can see.
    device_ids: list[str]
    # Live boxes on the list that the caller can't see.
    hidden_device_count: int
    entries: list[EntryOut]
    created_at: str
    can_edit: bool


class MixCreate(BaseModel):
    name: str
    # Absent or blank: the server proposes one from the name.
    slug: str | None = None


class EntrySave(BaseModel):
    # A kept entry sends its id; a new one sends source_id instead.
    id: int | None = None
    source_id: int | None = None
    item: str
    kind: EntryKind
    title: str | None = None


class MixSave(BaseModel):
    # The updated_at the draft was based on; anything else is a conflict.
    expected_updated_at: str
    name: str
    public: bool
    play_order: PlayOrder
    play_type: PlayType
    all_devices: bool
    # Kept as sent even while all_devices is true. Boxes the caller can't see
    # can't be listed here and stay on the mix.
    device_ids: list[str]
    entries: list[EntrySave] = Field(max_length=ENTRIES_MAX)


class WriteTagIn(BaseModel):
    device_id: str


class OwnerIn(BaseModel):
    user_id: int


def _search(raw: str | None) -> str | None:
    value = clean(raw or "")
    if value == "":
        return None
    require(
        single_line_problem(value) or length_problem(value, 1, SEARCH_MAX), "search"
    )
    return value


def _name(raw: str) -> str:
    value = clean(raw)
    require(single_line_problem(value) or length_problem(value, 1, NAME_MAX), "name")
    return value


def _given_slug(raw: str | None) -> str | None:
    value = normalize_slug(raw or "")
    if value == "":
        return None
    require(slug_problem(value), "slug")
    return value


async def _free_slug(conn, base: str) -> str:
    if not await mixes.slug_taken(conn, base):
        return base
    for _ in range(SUFFIX_ATTEMPTS):
        candidate = with_suffix(base)
        if not await mixes.slug_taken(conn, candidate):
            return candidate
    raise ApiError(ErrorCode.conflict, "couldn't find a free slug", field="slug")


def _out(row: mixes.MixSummary) -> dict:
    fields = asdict(row)
    owner = MixOwner(id=fields.pop("owner_id"), display_name=fields.pop("owner_name"))
    return {**fields, "owner": owner}


async def _box_viewer(conn, user: AuthUser) -> int | None:
    """The user, for `app.db.mixes`, or None when they see every box."""
    return None if await can(conn, user, "device.view") else user.id


async def _may_edit(conn, user: AuthUser, access: MixAccess) -> bool:
    if user.is_owner:
        return True
    return access.owner_id == user.id and await can(conn, user, "mixes.edit")


async def _access(conn, user: AuthUser, mix_id: int, *, edit: bool) -> MixAccess:
    """Not found unless the user can see the mix; forbidden for a write they
    can't make."""
    access = await mixes.get_access(conn, mix_id)
    if access is None or not (
        user.is_owner or access.owner_id == user.id or access.public
    ):
        raise ApiError(ErrorCode.not_found)
    if edit and not await _may_edit(conn, user, access):
        raise ApiError(ErrorCode.forbidden)
    return access


async def _detail(conn, user: AuthUser, mix_id: int) -> MixDetail:
    access = await _access(conn, user, mix_id, edit=False)
    detail = await mixes.get_detail(conn, mix_id, await _box_viewer(conn, user))
    if detail is None:
        raise ApiError(ErrorCode.not_found)
    return MixDetail(**_out(detail), can_edit=await _may_edit(conn, user, access))


@router.get("/mixes")
async def list_mixes(
    request: Request,
    user: AuthUser = Depends(require_user),  # noqa: B008
    page: PageParams = Depends(page_params),  # noqa: B008
    sort: Sort = Depends(_sort),  # noqa: B008
    show: Show = "mine",
    search: str | None = None,
    needs_attention: bool = False,
) -> MixPage:
    """`show` is `mine`, `shared` (other users' public mixes) or `all`, which
    is the server owner's only. `needs_attention` keeps mixes with nothing to
    play, or with missing or unusable entries. `search` matches the name or
    the slug."""
    if show == "all" and not user.is_owner:
        raise ApiError(ErrorCode.forbidden)
    filters = {
        "show": show,
        "user_id": user.id,
        "search": _search(search),
        "needs_attention": needs_attention,
    }
    async with request.app.state.db.read() as conn:
        total = await mixes.count_mixes(conn, **filters)
        rows = await mixes.list_mixes(
            conn,
            sort=sort,
            viewer=await _box_viewer(conn, user),
            limit=page.limit,
            offset=page.offset,
            **filters,
        )
    return MixPage(
        items=[MixOut(**_out(row)) for row in rows],
        total=total,
        limit=page.limit,
        offset=page.offset,
    )


@router.get("/mixes/{mix_id}")
async def get_mix(
    request: Request,
    mix_id: int,
    user: AuthUser = Depends(require_user),  # noqa: B008
) -> MixDetail:
    async with request.app.state.db.read() as conn:
        return await _detail(conn, user, mix_id)


@router.post("/mixes", status_code=201)
async def create_mix(
    request: Request,
    body: MixCreate,
    actor: AuthUser = Depends(_require_edit),  # noqa: B008
) -> MixDetail:
    """A new mix is the caller's, private, applies to every box and has no
    entries. A given slug that's taken is a conflict; a proposed one gets a
    random suffix instead."""
    name = _name(body.name)
    given = _given_slug(body.slug)
    # Writes hold the database lock, so a slug found free stays free until
    # the insert.
    async with request.app.state.db.write() as conn:
        slug = (
            given if given is not None else await _free_slug(conn, propose_slug(name))
        )
        try:
            mix_id = await mixes.create(
                conn, slug=slug, name=name, actor=actor.id, now=timestamp()
            )
        except mixes.SlugTaken:
            raise ApiError(ErrorCode.conflict, "is taken", field="slug") from None
        return await _detail(conn, actor, mix_id)


def _entry_draft(index: int, entry: EntrySave) -> EntryDraft:
    """`item` is the source's own id, so it's checked but never changed."""
    field = f"entries.{index}"
    require(
        single_line_problem(entry.item) or length_problem(entry.item, 1, ITEM_MAX),
        f"{field}.item",
    )
    title = clean(entry.title or "") or None
    if title is not None:
        require(
            single_line_problem(title) or length_problem(title, 0, TITLE_MAX),
            f"{field}.title",
        )
    return EntryDraft(
        item=entry.item,
        kind=entry.kind,
        title=title,
        id=entry.id,
        source_id=entry.source_id,
    )


@router.put("/mixes/{mix_id}")
async def save_mix(
    request: Request,
    mix_id: int,
    body: MixSave,
    actor: AuthUser = Depends(require_user),  # noqa: B008
) -> MixDetail:
    """Replaces the whole mix. A body equal to the current state changes
    nothing, `updated_at` included."""
    draft = MixDraft(
        expected_updated_at=body.expected_updated_at,
        name=_name(body.name),
        public=body.public,
        play_order=body.play_order,
        play_type=body.play_type,
        all_devices=body.all_devices,
        device_ids=tuple(body.device_ids),
        entries=tuple(_entry_draft(i, e) for i, e in enumerate(body.entries)),
    )
    async with request.app.state.db.write() as conn:
        await _access(conn, actor, mix_id, edit=True)
        viewer = await _box_viewer(conn, actor)
        try:
            await mixes.save(conn, mix_id, draft, actor.id, timestamp(), viewer=viewer)
        except mixes.MixMissing:
            raise ApiError(ErrorCode.not_found) from None
        except mixes.Stale:
            raise ApiError(
                ErrorCode.conflict, "the mix changed since it was loaded"
            ) from None
        except mixes.EntryProblem as problem:
            raise ApiError(
                ErrorCode.invalid_request,
                problem.message,
                field=f"entries.{problem.index}.{problem.field}",
            ) from None
        except mixes.DeviceProblem as problem:
            raise ApiError(
                ErrorCode.invalid_request,
                problem.message,
                field=f"device_ids.{problem.index}",
            ) from None
        return await _detail(conn, actor, mix_id)


@router.delete("/mixes/{mix_id}", status_code=204)
async def delete_mix(
    request: Request,
    mix_id: int,
    actor: AuthUser = Depends(require_user),  # noqa: B008
) -> Response:
    """A hard delete: the slug stops resolving at once and is free again.
    Refused while the mix's box list has boxes the caller can't see, since
    those boxes would stop playing the tag."""
    async with request.app.state.db.write() as conn:
        access = await _access(conn, actor, mix_id, edit=True)
        if not access.all_devices:
            viewer = await _box_viewer(conn, actor)
            _, hidden = await mixes.listed_devices(conn, mix_id, viewer)
            if hidden:
                raise ApiError(ErrorCode.mix_in_use)
        if not await mixes.hard_delete(conn, mix_id):
            raise ApiError(ErrorCode.not_found)
    return Response(status_code=204)


def _source_title(raw: str) -> str | None:
    title = one_line(raw)[:TITLE_MAX].rstrip()
    return title or None


async def _check_source(
    registry, source_id: int, entries: list[EntryDetail]
) -> list[CheckResult]:
    """Nothing for a source that can't answer, so its entries stay as they
    are."""
    try:
        source = await registry.get(source_id)
        found = await source.lookup(list(dict.fromkeys(e.item for e in entries)))
    except SourceError as err:
        log.info("source %s check skipped: %s", source_id, err.log_detail or err.code)
        return []
    results = []
    for entry in entries:
        node = found.get(entry.item)
        if node is None:
            results.append(CheckResult(entry.id, entry.item, "missing"))
        else:
            results.append(
                CheckResult(entry.id, entry.item, "ok", _source_title(node.title))
            )
    return results


@router.post("/mixes/{mix_id}/check")
async def check_mix(
    request: Request,
    mix_id: int,
    actor: AuthUser = Depends(require_user),  # noqa: B008
) -> MixDetail:
    """Looks every live entry up on its source. Sources are called outside
    any transaction, so a slow one doesn't hold the database."""
    async with request.app.state.db.read() as conn:
        await _access(conn, actor, mix_id, edit=True)
        detail = await mixes.get_detail(conn, mix_id)
    if detail is None:
        raise ApiError(ErrorCode.not_found)
    by_source: dict[int, list[EntryDetail]] = {}
    for entry in detail.entries:
        if entry.source_usable:
            by_source.setdefault(entry.source_id, []).append(entry)
    registry = request.app.state.sources
    groups = await asyncio.gather(
        *(_check_source(registry, sid, entries) for sid, entries in by_source.items())
    )
    async with request.app.state.db.write() as conn:
        await mixes.record_checks(
            conn, mix_id, [r for group in groups for r in group], timestamp()
        )
        return await _detail(conn, actor, mix_id)


@router.post("/mixes/{mix_id}/write-tag", status_code=202)
async def write_tag(
    request: Request,
    mix_id: int,
    body: WriteTagIn,
    actor: AuthUser = Depends(require_user),  # noqa: B008
) -> Response:
    """Sends the box `write_tag` with the slug. 202 means only that it was
    sent; the box doesn't report back. Any mix the caller can see may be
    written."""
    async with request.app.state.db.read() as conn:
        await _access(conn, actor, mix_id, edit=False)
        detail = await mixes.get_detail(conn, mix_id)
        if detail is None:
            raise ApiError(ErrorCode.not_found)
        # Before the existence check, so it doesn't reveal which ids exist.
        if not await can(conn, actor, "device.control", body.device_id):
            raise ApiError(ErrorCode.forbidden)
        device = await devices.get(conn, body.device_id)
    if device is None or device.revoked:
        raise ApiError(
            ErrorCode.invalid_request,
            "is not a box that can be sent commands",
            field="device_id",
        )
    try:
        await request.app.state.mqtt.send_write_tag(device.id, detail.slug)
    except MqttNotConnected:
        raise ApiError(ErrorCode.mqtt_unavailable) from None
    log.info("user %s sent write_tag for mix %s to %s", actor.id, mix_id, device.id)
    return Response(status_code=202)


def _duplicate_name(name: str) -> str:
    return f"{name[: NAME_MAX - len(DUPLICATE_SUFFIX)].rstrip()}{DUPLICATE_SUFFIX}"


@router.post("/mixes/{mix_id}/copy", status_code=201)
async def copy_mix(
    request: Request,
    mix_id: int,
    actor: AuthUser = Depends(_require_edit),  # noqa: B008
) -> MixDetail:
    """A new private mix of the caller's with the original's settings, live
    entries and the listed boxes the caller can see. A copy of the caller's own
    mix, a duplicate, is named "{name} copy"; any other keeps its name. The
    slug is proposed from the new name."""
    async with request.app.state.db.write() as conn:
        access = await _access(conn, actor, mix_id, edit=False)
        own = access.owner_id == actor.id
        name = _duplicate_name(access.name) if own else access.name
        slug = await _free_slug(conn, propose_slug(name))
        new_id = await mixes.copy(
            conn,
            mix_id,
            slug=slug,
            name=name,
            actor=actor.id,
            viewer=await _box_viewer(conn, actor),
            now=timestamp(),
        )
        return await _detail(conn, actor, new_id)


@router.put("/mixes/{mix_id}/owner")
async def set_owner(
    request: Request,
    mix_id: int,
    body: OwnerIn,
    actor: AuthUser = Depends(require_user),  # noqa: B008
) -> MixDetail:
    """Server owner only. The new owner is any live user who isn't disabled;
    the box list and `public` stay as they are."""
    if not actor.is_owner:
        raise ApiError(ErrorCode.forbidden)
    async with request.app.state.db.write() as conn:
        if await mixes.get_access(conn, mix_id) is None:
            raise ApiError(ErrorCode.not_found)
        if await users.get_active(conn, body.user_id) is None:
            raise ApiError(
                ErrorCode.invalid_request, "is not an active user", field="user_id"
            )
        await mixes.set_owner(conn, mix_id, body.user_id, actor.id, timestamp())
        return await _detail(conn, actor, mix_id)
