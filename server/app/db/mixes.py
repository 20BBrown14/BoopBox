from dataclasses import dataclass
from typing import Literal

from sqlalchemy import (
    ColumnElement,
    Select,
    case,
    delete,
    exists,
    func,
    insert,
    not_,
    or_,
    select,
    true,
    update,
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.sorting import Sort, apply_sort
from app.db.tables import (
    devices,
    media_sources,
    mix_devices,
    mix_entries,
    mixes,
    playback_progress,
    user_device_permissions,
    users,
)

Show = Literal["mine", "shared", "all"]

# Prefix for an item while a save moves it between entries. Item validation
# rejects control characters, so no real item starts with it. Not NUL, because
# SQLite's length() stops at a NUL and the item CHECK would fail.
_PLACEHOLDER = "\x01"


class SlugTaken(Exception):
    """Another mix has this slug."""


class MixMissing(Exception):
    """No mix has this id."""


class Stale(Exception):
    """The mix changed since the client read it."""


class EntryProblem(Exception):
    def __init__(self, index: int, field: str, message: str) -> None:
        super().__init__(f"entries.{index}.{field}: {message}")
        self.index = index
        self.field = field
        self.message = message


class DeviceProblem(Exception):
    def __init__(self, index: int, message: str) -> None:
        super().__init__(f"device_ids.{index}: {message}")
        self.index = index
        self.message = message


@dataclass(frozen=True)
class Mix:
    id: int
    slug: str
    all_devices: bool
    play_order: str
    play_type: str


@dataclass(frozen=True)
class Entry:
    id: int
    source_id: int
    item: str
    kind: str
    status: str
    source_usable: bool


@dataclass(frozen=True)
class MixAccess:
    name: str
    owner_id: int
    public: bool
    all_devices: bool


@dataclass(frozen=True)
class MixSummary:
    id: int
    slug: str
    name: str
    owner_id: int
    owner_name: str
    public: bool
    all_devices: bool
    device_count: int
    play_order: str
    play_type: str
    entry_count: int
    missing_count: int
    unusable_count: int
    updated_at: str


@dataclass(frozen=True)
class EntryDetail:
    id: int
    source_id: int
    source_name: str | None
    source_usable: bool
    item: str
    kind: str
    title: str | None
    status: str
    status_checked_at: str | None


@dataclass(frozen=True)
class MixDetail(MixSummary):
    created_at: str
    device_ids: tuple[str, ...]
    hidden_device_count: int
    entries: tuple[EntryDetail, ...]


@dataclass(frozen=True)
class EntryDraft:
    """An entry as the client wants it. A kept entry has `id`; a new one has
    `source_id` instead."""

    item: str
    kind: str
    title: str | None
    id: int | None = None
    source_id: int | None = None


@dataclass(frozen=True)
class MixDraft:
    expected_updated_at: str
    name: str
    public: bool
    play_order: str
    play_type: str
    all_devices: bool
    # Only boxes the editor can see; the others on the mix are kept.
    device_ids: tuple[str, ...]
    entries: tuple[EntryDraft, ...]


def _source_usable() -> ColumnElement:
    s = media_sources.c
    return s.deleted_at.is_(None) & (s.enabled == 1)


def _box_visible(device_id: ColumnElement, viewer: int | None) -> ColumnElement:
    """`viewer` is a user who sees only boxes granted to them one by one, or
    None for someone who sees every box."""
    if viewer is None:
        return true()
    g = user_device_permissions.c
    return exists().where(
        g.user_id == viewer,
        g.device_id == device_id,
        g.permission_id == "device.view",
    )


async def find_by_slug(conn: AsyncConnection, slug: str) -> Mix | None:
    m = mixes.c
    row = (
        await conn.execute(
            select(m.id, m.slug, m.all_devices, m.play_order, m.play_type).where(
                m.slug == slug
            )
        )
    ).first()
    if row is None:
        return None
    return Mix(**{**row._mapping, "all_devices": bool(row.all_devices)})


async def device_listed(conn: AsyncConnection, mix_id: int, device_id: str) -> bool:
    d = mix_devices.c
    return bool(
        await conn.scalar(
            select(exists().where(d.mix_id == mix_id, d.device_id == device_id))
        )
    )


async def live_entries(conn: AsyncConnection, mix_id: int) -> list[Entry]:
    """Live entries in play order, each flagged with whether its source is
    live and enabled."""
    e, s = mix_entries.c, media_sources.c
    usable = _source_usable().label("source_usable")
    rows = await conn.execute(
        select(e.id, e.source_id, e.item, e.kind, e.status, usable)
        .join(media_sources, s.id == e.source_id)
        .where(e.mix_id == mix_id, e.deleted_at.is_(None))
        .order_by(e.position, e.created_at, e.id)
    )
    return [
        Entry(**{**row._mapping, "source_usable": bool(row.source_usable)})
        for row in rows
    ]


async def set_entry_status(
    conn: AsyncConnection, entry_id: int, status: str, now: str
) -> None:
    """Telemetry: doesn't bump updated_*."""
    await conn.execute(
        update(mix_entries)
        .where(mix_entries.c.id == entry_id)
        .values(status=status, status_checked_at=now)
    )


def _summary_select(
    *,
    viewer: int | None = None,
    search: str | None = None,
    needs_attention: bool = False,
) -> Select:
    """`viewer` as for `_box_visible`: `device_count` counts only boxes they
    can see."""
    m, e, s, d = mixes.c, mix_entries.c, media_sources.c, mix_devices.c
    entries = (
        select(
            e.mix_id,
            func.count().label("total"),
            func.sum(case((e.status == "missing", 1), else_=0)).label("missing"),
            func.sum(case((not_(_source_usable()), 1), else_=0)).label("unusable"),
        )
        .select_from(mix_entries.join(media_sources, s.id == e.source_id))
        .where(e.deleted_at.is_(None))
        .group_by(e.mix_id)
        .subquery()
    )
    boxes = (
        select(d.mix_id, func.count().label("total"))
        .select_from(mix_devices.join(devices, devices.c.id == d.device_id))
        .where(devices.c.deleted_at.is_(None), _box_visible(d.device_id, viewer))
        .group_by(d.mix_id)
        .subquery()
    )
    entry_count = func.coalesce(entries.c.total, 0)
    missing_count = func.coalesce(entries.c.missing, 0)
    unusable_count = func.coalesce(entries.c.unusable, 0)
    stmt = select(
        m.id,
        m.slug,
        m.name,
        m.owner_id,
        users.c.display_name.label("owner_name"),
        m.public,
        m.all_devices,
        func.coalesce(boxes.c.total, 0).label("device_count"),
        m.play_order,
        m.play_type,
        entry_count.label("entry_count"),
        missing_count.label("missing_count"),
        unusable_count.label("unusable_count"),
        m.updated_at,
    ).select_from(
        mixes.join(users, users.c.id == m.owner_id)
        .outerjoin(entries, entries.c.mix_id == m.id)
        .outerjoin(boxes, boxes.c.mix_id == m.id)
    )
    if search:
        # instr rather than LIKE, so % and _ in the search are literal.
        q = func.lower(search)
        stmt = stmt.where(
            or_(func.instr(func.lower(m.name), q) > 0, func.instr(m.slug, q) > 0)
        )
    if needs_attention:
        stmt = stmt.where(or_(entry_count == 0, missing_count > 0, unusable_count > 0))
    return stmt


def _summary_fields(row) -> dict:
    return {
        **row._mapping,
        "public": bool(row.public),
        "all_devices": bool(row.all_devices),
    }


def _sort_columns() -> dict[str, ColumnElement]:
    m = mixes.c
    return {
        "name": func.lower(m.name),
        "slug": m.slug,
        "updated_at": m.updated_at,
        "owner": func.lower(users.c.display_name),
    }


def _shown(stmt: Select, show: Show, user_id: int | None) -> Select:
    """`mine` is the user's own mixes, `shared` other owners' public ones."""
    m = mixes.c
    if show == "mine":
        return stmt.where(m.owner_id == user_id)
    if show == "shared":
        return stmt.where(m.public == 1, m.owner_id != user_id)
    return stmt


async def list_mixes(
    conn: AsyncConnection,
    *,
    sort: Sort,
    show: Show = "all",
    user_id: int | None = None,
    viewer: int | None = None,
    search: str | None = None,
    needs_attention: bool = False,
    limit: int,
    offset: int,
) -> list[MixSummary]:
    """`user_id` is who `show` is relative to; `viewer` as for
    `_summary_select`."""
    filtered = _summary_select(
        viewer=viewer, search=search, needs_attention=needs_attention
    )
    stmt = apply_sort(
        _shown(filtered, show, user_id), sort, _sort_columns(), mixes.c.id
    )
    rows = await conn.execute(stmt.limit(limit).offset(offset))
    return [MixSummary(**_summary_fields(row)) for row in rows]


async def count_mixes(
    conn: AsyncConnection,
    *,
    show: Show = "all",
    user_id: int | None = None,
    search: str | None = None,
    needs_attention: bool = False,
) -> int:
    filtered = _shown(
        _summary_select(search=search, needs_attention=needs_attention),
        show,
        user_id,
    )
    return await conn.scalar(select(func.count()).select_from(filtered.subquery()))


async def get_access(conn: AsyncConnection, mix_id: int) -> MixAccess | None:
    m = mixes.c
    row = (
        await conn.execute(
            select(m.name, m.owner_id, m.public, m.all_devices).where(m.id == mix_id)
        )
    ).first()
    if row is None:
        return None
    return MixAccess(
        name=row.name,
        owner_id=row.owner_id,
        public=bool(row.public),
        all_devices=bool(row.all_devices),
    )


async def listed_devices(
    conn: AsyncConnection, mix_id: int, viewer: int | None
) -> tuple[list[str], list[str]]:
    """The live boxes on the mix's list: those `viewer` can see, and the rest."""
    d = mix_devices.c
    rows = await conn.execute(
        select(d.device_id, _box_visible(d.device_id, viewer).label("visible"))
        .join(devices, devices.c.id == d.device_id)
        .where(d.mix_id == mix_id, devices.c.deleted_at.is_(None))
        .order_by(d.device_id)
    )
    visible, hidden = [], []
    for row in rows:
        (visible if row.visible else hidden).append(row.device_id)
    return visible, hidden


async def get_detail(
    conn: AsyncConnection, mix_id: int, viewer: int | None = None
) -> MixDetail | None:
    """`viewer` as for `_summary_select`; boxes they can't see are only
    counted."""
    m, e, s = mixes.c, mix_entries.c, media_sources.c
    row = (
        await conn.execute(
            _summary_select(viewer=viewer)
            .add_columns(m.created_at)
            .where(m.id == mix_id)
        )
    ).first()
    if row is None:
        return None
    visible, hidden = await listed_devices(conn, mix_id, viewer)
    entries = await conn.execute(
        select(
            e.id,
            e.source_id,
            case((s.deleted_at.is_(None), s.name)).label("source_name"),
            _source_usable().label("source_usable"),
            e.item,
            e.kind,
            e.title,
            e.status,
            e.status_checked_at,
        )
        .join(media_sources, s.id == e.source_id)
        .where(e.mix_id == mix_id, e.deleted_at.is_(None))
        .order_by(e.position, e.created_at, e.id)
    )
    return MixDetail(
        **_summary_fields(row),
        device_ids=tuple(visible),
        hidden_device_count=len(hidden),
        entries=tuple(
            EntryDetail(**{**r._mapping, "source_usable": bool(r.source_usable)})
            for r in entries
        ),
    )


async def slug_taken(conn: AsyncConnection, slug: str) -> bool:
    return bool(await conn.scalar(select(exists().where(mixes.c.slug == slug))))


async def create(
    conn: AsyncConnection, *, slug: str, name: str, actor: int, now: str
) -> int:
    """The new mix's id, owned by `actor`. It applies to every box and has no
    entries. Raises `SlugTaken`."""
    try:
        return await conn.scalar(
            insert(mixes)
            .values(
                slug=slug,
                name=name,
                owner_id=actor,
                created_at=now,
                created_by=actor,
                updated_at=now,
                updated_by=actor,
            )
            .returning(mixes.c.id)
        )
    except IntegrityError as err:
        if "UNIQUE constraint failed: mixes.slug" in str(err.orig):
            raise SlugTaken() from err
        raise


async def save(
    conn: AsyncConnection,
    mix_id: int,
    draft: MixDraft,
    actor: int,
    now: str,
    *,
    viewer: int | None = None,
) -> bool:
    """Applies the draft as a diff inside the caller's write transaction.
    Every check runs before the first write. Returns whether anything
    changed; only then are the mix's `updated_*` bumped. `viewer` as for
    `_box_visible`: listed boxes they can't see stay listed."""
    m, e = mixes.c, mix_entries.c
    current = (
        await conn.execute(
            select(
                m.name,
                m.public,
                m.play_order,
                m.play_type,
                m.all_devices,
                m.updated_at,
            ).where(m.id == mix_id)
        )
    ).first()
    if current is None:
        raise MixMissing()
    if current.updated_at != draft.expected_updated_at:
        raise Stale()
    live = {
        row.id: row
        for row in await conn.execute(
            select(e.id, e.source_id, e.item, e.kind, e.title, e.position)
            .where(e.mix_id == mix_id, e.deleted_at.is_(None))
            .order_by(e.position, e.created_at, e.id)
        )
    }
    planned = await _plan_entries(conn, live, draft.entries)
    wanted = await _check_devices(conn, draft.device_ids, viewer)
    _, hidden = await listed_devices(conn, mix_id, viewer)
    wanted |= set(hidden)

    entries_changed = await _write_entries(conn, mix_id, live, planned, actor, now)
    devices_changed = await _write_devices(conn, mix_id, wanted, actor, now)

    play = (draft.play_order, draft.play_type)
    settings_changed = (draft.name, draft.public, *play, draft.all_devices) != (
        current.name,
        bool(current.public),
        current.play_order,
        current.play_type,
        bool(current.all_devices),
    )
    old_list = [(row.source_id, row.item, row.kind) for row in live.values()]
    new_list = [(source_id, d.item, d.kind) for d, source_id in planned]
    queue_changed = old_list != new_list or play != (
        current.play_order,
        current.play_type,
    )
    await _drop_progress(
        conn,
        mix_id,
        everything=queue_changed,
        keep=None if draft.all_devices else wanted,
    )

    changed = entries_changed or devices_changed or settings_changed
    if changed:
        await conn.execute(
            update(mixes)
            .where(m.id == mix_id)
            .values(
                name=draft.name,
                public=int(draft.public),
                play_order=draft.play_order,
                play_type=draft.play_type,
                all_devices=int(draft.all_devices),
                updated_at=now,
                updated_by=actor,
            )
        )
    return changed


async def _plan_entries(
    conn: AsyncConnection, live: dict, drafts: tuple[EntryDraft, ...]
) -> list[tuple[EntryDraft, int]]:
    """Each draft with the source it ends up on, or the first problem."""
    s = media_sources.c
    asked = {d.source_id for d in drafts if d.id is None and d.source_id is not None}
    sources = set()
    if asked:
        sources = set(
            await conn.scalars(
                select(s.id).where(s.id.in_(asked), s.deleted_at.is_(None))
            )
        )
    seen_ids: set[int] = set()
    seen_pairs: set[tuple[int, str]] = set()
    planned = []
    for index, d in enumerate(drafts):
        if d.id is not None:
            row = live.get(d.id)
            if row is None:
                raise EntryProblem(index, "id", "is not an entry of this mix")
            if d.id in seen_ids:
                raise EntryProblem(index, "id", "is listed twice")
            seen_ids.add(d.id)
            if d.source_id is not None and d.source_id != row.source_id:
                raise EntryProblem(index, "source_id", "can't be changed")
            source_id = row.source_id
        else:
            if d.source_id is None:
                raise EntryProblem(index, "source_id", "is required")
            if d.source_id not in sources:
                raise EntryProblem(index, "source_id", "is not a source")
            source_id = d.source_id
        if (source_id, d.item) in seen_pairs:
            raise EntryProblem(index, "item", "is already in this mix")
        seen_pairs.add((source_id, d.item))
        planned.append((d, source_id))
    return planned


async def _check_devices(
    conn: AsyncConnection, device_ids: tuple[str, ...], viewer: int | None
) -> set:
    """A box the viewer can't see gets the same problem as an unknown one, so
    the answer doesn't reveal it exists."""
    wanted = set(device_ids)
    if not wanted:
        return wanted
    c = devices.c
    known = set(
        await conn.scalars(
            select(c.id).where(
                c.id.in_(wanted), c.deleted_at.is_(None), _box_visible(c.id, viewer)
            )
        )
    )
    for index, device_id in enumerate(device_ids):
        if device_id not in known:
            raise DeviceProblem(index, "is not a box")
    return wanted


async def _write_entries(
    conn: AsyncConnection,
    mix_id: int,
    live: dict,
    planned: list[tuple[EntryDraft, int]],
    actor: int,
    now: str,
) -> bool:
    """Frees every (source, item) pair that's going away before anything
    takes it, so the partial unique index never sees two live rows."""
    t, e = mix_entries, mix_entries.c
    kept = {d.id for d, _ in planned if d.id is not None}
    dropped = [entry_id for entry_id in live if entry_id not in kept]
    if dropped:
        await conn.execute(
            update(t).where(e.id.in_(dropped)).values(deleted_at=now, deleted_by=actor)
        )
    for d, _ in planned:
        if d.id is not None and d.item != live[d.id].item:
            await conn.execute(
                update(t).where(e.id == d.id).values(item=f"{_PLACEHOLDER}{d.id}")
            )

    changed = bool(dropped)
    for position, (d, _) in enumerate(planned):
        if d.id is None:
            continue
        row = live[d.id]
        values = {}
        if (d.item, d.kind) != (row.item, row.kind):
            values.update(
                item=d.item, kind=d.kind, status="unknown", status_checked_at=None
            )
        if d.title != row.title:
            values["title"] = d.title
        if position != row.position:
            values["position"] = position
        if values:
            await conn.execute(
                update(t)
                .where(e.id == d.id)
                .values(**values, updated_at=now, updated_by=actor)
            )
            changed = True

    added = [
        {
            "mix_id": mix_id,
            "source_id": source_id,
            "item": d.item,
            "kind": d.kind,
            "title": d.title,
            "position": position,
            "created_at": now,
            "created_by": actor,
            "updated_at": now,
            "updated_by": actor,
        }
        for position, (d, source_id) in enumerate(planned)
        if d.id is None
    ]
    if added:
        await conn.execute(insert(t), added)
    return changed or bool(added)


async def _write_devices(
    conn: AsyncConnection, mix_id: int, wanted: set, actor: int, now: str
) -> bool:
    """Rows for deleted boxes are removed too, but only live boxes count as a
    change, since only they show in the detail."""
    d = mix_devices.c
    rows = await conn.execute(
        select(d.device_id, devices.c.deleted_at.is_(None).label("live"))
        .join(devices, devices.c.id == d.device_id)
        .where(d.mix_id == mix_id)
    )
    current = {row.device_id: bool(row.live) for row in rows}
    removed = [device_id for device_id in current if device_id not in wanted]
    added = sorted(device_id for device_id in wanted if device_id not in current)
    if removed:
        await conn.execute(
            delete(mix_devices).where(d.mix_id == mix_id, d.device_id.in_(removed))
        )
    if added:
        await conn.execute(
            insert(mix_devices),
            [
                {
                    "mix_id": mix_id,
                    "device_id": device_id,
                    "created_at": now,
                    "created_by": actor,
                }
                for device_id in added
            ],
        )
    return bool(added) or any(current[device_id] for device_id in removed)


async def _drop_progress(
    conn: AsyncConnection, mix_id: int, *, everything: bool, keep: set | None
) -> None:
    """`keep` is the boxes still allowed to play the slug, or None for all."""
    p = playback_progress.c
    stmt = delete(playback_progress).where(p.mix_id == mix_id)
    if everything:
        await conn.execute(stmt)
    elif keep is not None:
        await conn.execute(stmt.where(p.device_id.not_in(keep)))


async def hard_delete(conn: AsyncConnection, mix_id: int) -> bool:
    """The cascades take entries, boxes and progress. Boops keep their slug
    and lose the mix and entry ids."""
    result = await conn.execute(delete(mixes).where(mixes.c.id == mix_id))
    return result.rowcount > 0


async def copy(
    conn: AsyncConnection,
    mix_id: int,
    *,
    slug: str,
    name: str,
    actor: int,
    viewer: int | None,
    now: str,
) -> int:
    """The new mix's id: `actor`'s, private, with the original's settings,
    live entries and the listed boxes `viewer` can see. Raises `SlugTaken`."""
    m, e = mixes.c, mix_entries.c
    source = (
        await conn.execute(
            select(m.all_devices, m.play_order, m.play_type).where(m.id == mix_id)
        )
    ).first()
    if source is None:
        raise MixMissing()
    try:
        new_id = await conn.scalar(
            insert(mixes)
            .values(
                slug=slug,
                name=name,
                owner_id=actor,
                all_devices=source.all_devices,
                play_order=source.play_order,
                play_type=source.play_type,
                created_at=now,
                created_by=actor,
                updated_at=now,
                updated_by=actor,
            )
            .returning(m.id)
        )
    except IntegrityError as err:
        if "UNIQUE constraint failed: mixes.slug" in str(err.orig):
            raise SlugTaken() from err
        raise
    rows = await conn.execute(
        select(e.source_id, e.item, e.kind, e.title, e.status, e.status_checked_at)
        .where(e.mix_id == mix_id, e.deleted_at.is_(None))
        .order_by(e.position, e.created_at, e.id)
    )
    entries = [
        {
            **row._mapping,
            "mix_id": new_id,
            "position": position,
            "created_at": now,
            "created_by": actor,
            "updated_at": now,
            "updated_by": actor,
        }
        for position, row in enumerate(rows)
    ]
    if entries:
        await conn.execute(insert(mix_entries), entries)
    visible, _ = await listed_devices(conn, mix_id, viewer)
    if visible:
        await conn.execute(
            insert(mix_devices),
            [
                {
                    "mix_id": new_id,
                    "device_id": device_id,
                    "created_at": now,
                    "created_by": actor,
                }
                for device_id in visible
            ],
        )
    return new_id


async def set_owner(
    conn: AsyncConnection, mix_id: int, owner_id: int, actor: int, now: str
) -> bool:
    """Whether the owner changed."""
    m = mixes.c
    result = await conn.execute(
        update(mixes)
        .where(m.id == mix_id, m.owner_id != owner_id)
        .values(owner_id=owner_id, updated_at=now, updated_by=actor)
    )
    return result.rowcount > 0


async def hand_over(
    conn: AsyncConnection, from_user: int, to_user: int, actor: int, now: str
) -> None:
    """Every mix `from_user` owns becomes `to_user`'s."""
    await conn.execute(
        update(mixes)
        .where(mixes.c.owner_id == from_user)
        .values(owner_id=to_user, updated_at=now, updated_by=actor)
    )


@dataclass(frozen=True)
class CheckResult:
    entry_id: int
    # The item that was looked up, so an entry edited since is left alone.
    item: str
    status: str
    # The source's title for a found item; None leaves the title alone.
    title: str | None = None


async def record_checks(
    conn: AsyncConnection, mix_id: int, results: list[CheckResult], now: str
) -> None:
    """Telemetry: doesn't bump updated_*."""
    e = mix_entries.c
    for result in results:
        values = {"status": result.status, "status_checked_at": now}
        if result.title is not None:
            values["title"] = result.title
        await conn.execute(
            update(mix_entries)
            .where(
                e.id == result.entry_id,
                e.mix_id == mix_id,
                e.item == result.item,
                e.deleted_at.is_(None),
            )
            .values(**values)
        )
