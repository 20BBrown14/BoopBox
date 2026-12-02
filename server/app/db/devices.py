from dataclasses import dataclass

from sqlalchemy import (
    ColumnElement,
    Select,
    delete,
    exists,
    func,
    insert,
    select,
    update,
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.sorting import Sort, apply_sort
from app.db.tables import devices as t
from app.db.tables import playback_progress
from app.db.tables import user_device_permissions as grants
from app.types.device import Device


class DeviceIdTaken(Exception):
    """The id belongs to another device, live or deleted."""


async def get(conn: AsyncConnection, device_id: str) -> Device | None:
    """A live (not deleted) device, revoked or not."""
    row = (
        await conn.execute(
            select(
                t.c.id,
                t.c.friendly_name,
                t.c.mqtt_account,
                t.c.revoked,
                t.c.ota_secret_hash,
                t.c.device_token_hash,
                t.c.last_seen_at,
                t.c.firmware_version,
            ).where(t.c.id == device_id, t.c.deleted_at.is_(None))
        )
    ).first()
    if row is None:
        return None
    return Device(**{**row._mapping, "revoked": bool(row.revoked)})


@dataclass(frozen=True)
class DeviceName:
    id: str
    friendly_name: str | None
    revoked: bool


async def list_names(conn: AsyncConnection) -> list[DeviceName]:
    """Every live device, revoked or not, by id."""
    rows = await conn.execute(
        select(t.c.id, t.c.friendly_name, t.c.revoked)
        .where(t.c.deleted_at.is_(None))
        .order_by(t.c.id)
    )
    return [DeviceName(row.id, row.friendly_name, bool(row.revoked)) for row in rows]


@dataclass(frozen=True)
class DeviceSummary:
    id: str
    friendly_name: str | None
    mqtt_account: str | None
    revoked: bool
    last_seen_at: str | None
    firmware_version: str | None
    ota_secret_set: bool
    device_token_set: bool
    created_at: str
    updated_at: str


def _summary_select() -> Select:
    return select(
        t.c.id,
        t.c.friendly_name,
        t.c.mqtt_account,
        t.c.revoked,
        t.c.last_seen_at,
        t.c.firmware_version,
        t.c.ota_secret_hash.is_not(None).label("ota_secret_set"),
        t.c.device_token_hash.is_not(None).label("device_token_set"),
        t.c.created_at,
        t.c.updated_at,
    ).where(t.c.deleted_at.is_(None))


def _summary(row) -> DeviceSummary:
    return DeviceSummary(
        **{
            **row._mapping,
            "revoked": bool(row.revoked),
            "ota_secret_set": bool(row.ota_secret_set),
            "device_token_set": bool(row.device_token_set),
        }
    )


def _viewable_by(user_id: int):
    return exists().where(
        grants.c.user_id == user_id,
        grants.c.device_id == t.c.id,
        grants.c.permission_id == "device.view",
    )


def _sort_columns() -> dict[str, ColumnElement]:
    return {
        "name": func.lower(func.coalesce(t.c.friendly_name, t.c.id)),
        "last_seen_at": t.c.last_seen_at,
    }


def _page(stmt: Select, sort: Sort, limit: int, offset: int) -> Select:
    return apply_sort(stmt, sort, _sort_columns(), t.c.id).limit(limit).offset(offset)


async def list_all(
    conn: AsyncConnection, *, limit: int, offset: int, sort: Sort
) -> list[DeviceSummary]:
    """A page of live devices, revoked or not."""
    rows = await conn.execute(_page(_summary_select(), sort, limit, offset))
    return [_summary(row) for row in rows]


async def count_all(conn: AsyncConnection) -> int:
    return await conn.scalar(
        select(func.count()).select_from(t).where(t.c.deleted_at.is_(None))
    )


async def list_for_user(
    conn: AsyncConnection, user_id: int, *, limit: int, offset: int, sort: Sort
) -> list[DeviceSummary]:
    """Like `list_all`, limited to devices with a per-device `device.view` grant.
    Global grants and the owner aren't considered; callers pick `list_all` then."""
    rows = await conn.execute(
        _page(_summary_select().where(_viewable_by(user_id)), sort, limit, offset)
    )
    return [_summary(row) for row in rows]


async def count_for_user(conn: AsyncConnection, user_id: int) -> int:
    return await conn.scalar(
        select(func.count())
        .select_from(t)
        .where(t.c.deleted_at.is_(None), _viewable_by(user_id))
    )


async def get_summary(conn: AsyncConnection, device_id: str) -> DeviceSummary | None:
    """A live device, revoked or not. No visibility check."""
    row = (await conn.execute(_summary_select().where(t.c.id == device_id))).first()
    return None if row is None else _summary(row)


async def touch(
    conn: AsyncConnection,
    device_id: str,
    now: str,
    firmware_version: str | None = None,
) -> None:
    """Telemetry: never bumps updated_*, never touches a revoked device."""
    values: dict = {"last_seen_at": now}
    if firmware_version is not None:
        values["firmware_version"] = firmware_version
    await conn.execute(
        update(t)
        .where(t.c.id == device_id, t.c.revoked == 0, t.c.deleted_at.is_(None))
        .values(**values)
    )


async def create(
    conn: AsyncConnection,
    device_id: str,
    friendly_name: str | None,
    mqtt_account: str | None,
    ota_hash: str | None,
    token_hash: str | None,
    actor: int,
    now: str,
) -> None:
    try:
        await conn.execute(
            insert(t).values(
                id=device_id,
                friendly_name=friendly_name,
                mqtt_account=mqtt_account,
                ota_secret_hash=ota_hash,
                device_token_hash=token_hash,
                created_at=now,
                created_by=actor,
                updated_at=now,
                updated_by=actor,
            )
        )
    except IntegrityError as err:
        # CHECK failures are IntegrityErrors too; only the primary key is a clash.
        if "UNIQUE constraint failed: devices.id" in str(err.orig):
            raise DeviceIdTaken from err
        raise


@dataclass(frozen=True)
class DeviceChanges:
    """Fields to set on a device; None leaves that field alone. Clearing a text
    field is `""`, stored as NULL."""

    friendly_name: str | None = None
    mqtt_account: str | None = None
    revoked: bool | None = None


async def update_device(
    conn: AsyncConnection, device_id: str, changes: DeviceChanges, actor: int, now: str
) -> None:
    """Apply what differs from the stored values on a live device, stamping
    `updated_*` only if something does."""
    current = (
        await conn.execute(
            select(t.c.friendly_name, t.c.mqtt_account, t.c.revoked).where(
                t.c.id == device_id, t.c.deleted_at.is_(None)
            )
        )
    ).first()
    if current is None:
        return
    values: dict = {}
    for name in ("friendly_name", "mqtt_account"):
        wanted = getattr(changes, name)
        if wanted is not None and (wanted or None) != getattr(current, name):
            values[name] = wanted or None
    if changes.revoked is not None and changes.revoked != bool(current.revoked):
        values["revoked"] = int(changes.revoked)
    if values:
        await _stamp(conn, device_id, values, actor, now)


async def soft_delete(
    conn: AsyncConnection, device_id: str, actor: int, now: str
) -> None:
    """Soft delete by hand, since ON DELETE CASCADE only fires on a real delete.
    Grants stay; nothing reads a deleted device's grants."""
    result = await conn.execute(
        update(t)
        .where(t.c.id == device_id, t.c.deleted_at.is_(None))
        .values(deleted_at=now, deleted_by=actor)
    )
    if result.rowcount:
        await conn.execute(
            delete(playback_progress).where(playback_progress.c.device_id == device_id)
        )


async def set_ota_secret_hash(
    conn: AsyncConnection, device_id: str, ota_hash: str, actor: int, now: str
) -> None:
    await _stamp(conn, device_id, {"ota_secret_hash": ota_hash}, actor, now)


async def set_device_token_hash(
    conn: AsyncConnection, device_id: str, token_hash: str, actor: int, now: str
) -> None:
    await _stamp(conn, device_id, {"device_token_hash": token_hash}, actor, now)


async def _stamp(
    conn: AsyncConnection, device_id: str, values: dict, actor: int, now: str
) -> None:
    await conn.execute(
        update(t)
        .where(t.c.id == device_id, t.c.deleted_at.is_(None))
        .values(**values, updated_at=now, updated_by=actor)
    )
