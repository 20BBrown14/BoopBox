from dataclasses import dataclass, field

from sqlalchemy import delete, exists, select, tuple_
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import (
    devices,
    permissions,
    user_device_permissions,
    user_permissions,
)


@dataclass
class Grants:
    global_ids: set[str] = field(default_factory=set)
    devices: dict[str, set[str]] = field(default_factory=dict)


async def list_grants(conn: AsyncConnection, user_id: int) -> Grants:
    """Stored grants only; the owner's implicit access isn't included. Grants on
    deleted devices are inert and left out."""
    g = user_permissions.c
    global_rows = await conn.execute(
        select(g.permission_id).where(g.user_id == user_id)
    )
    grants = Grants(global_ids=set(global_rows.scalars()))
    d = user_device_permissions.c
    rows = await conn.execute(
        select(d.device_id, d.permission_id)
        .join(devices, devices.c.id == d.device_id)
        .where(d.user_id == user_id, devices.c.deleted_at.is_(None))
    )
    for device_id, permission_id in rows:
        grants.devices.setdefault(device_id, set()).add(permission_id)
    return grants


async def replace_grants(
    conn: AsyncConnection,
    user_id: int,
    global_ids: set[str],
    devices: dict[str, set[str]],
    actor: int,
    now: str,
) -> None:
    """Make the user's grants exactly these, in the caller's write transaction.
    Unchanged grants keep their original granted_at and granted_by. Callers
    validate the ids first."""
    current = await list_grants(conn, user_id)

    g = user_permissions.c
    removed = current.global_ids - global_ids
    if removed:
        await conn.execute(
            delete(user_permissions).where(
                g.user_id == user_id, g.permission_id.in_(removed)
            )
        )
    added = global_ids - current.global_ids
    if added:
        await conn.execute(
            insert(user_permissions),
            [
                {
                    "user_id": user_id,
                    "permission_id": perm_id,
                    "granted_at": now,
                    "granted_by": actor,
                }
                for perm_id in sorted(added)
            ],
        )

    old = _pairs(current.devices)
    new = _pairs(devices)
    d = user_device_permissions.c
    removed_pairs = old - new
    if removed_pairs:
        await conn.execute(
            delete(user_device_permissions).where(
                d.user_id == user_id,
                tuple_(d.device_id, d.permission_id).in_(sorted(removed_pairs)),
            )
        )
    added_pairs = new - old
    if added_pairs:
        await conn.execute(
            insert(user_device_permissions),
            [
                {
                    "user_id": user_id,
                    "device_id": device_id,
                    "permission_id": perm_id,
                    "granted_at": now,
                    "granted_by": actor,
                }
                for device_id, perm_id in sorted(added_pairs)
            ],
        )


def _pairs(devices: dict[str, set[str]]) -> set[tuple[str, str]]:
    return {(device_id, perm) for device_id, perms in devices.items() for perm in perms}


async def upsert_catalog(
    conn: AsyncConnection, catalog: dict[str, tuple[str, str]]
) -> None:
    """Rows not in the catalog are left alone; grants may still reference them."""
    for perm_id, (scope, description) in catalog.items():
        stmt = insert(permissions).values(
            id=perm_id, scope=scope, description=description
        )
        await conn.execute(
            stmt.on_conflict_do_update(
                index_elements=[permissions.c.id],
                set_={
                    "scope": stmt.excluded.scope,
                    "description": stmt.excluded.description,
                },
            )
        )


async def has_grant(
    conn: AsyncConnection, user_id: int, permission: str, device_id: str | None
) -> bool:
    g = user_permissions.c
    if await conn.scalar(
        select(exists().where(g.user_id == user_id, g.permission_id == permission))
    ):
        return True
    if device_id is None:
        return False
    d = user_device_permissions.c
    return bool(
        await conn.scalar(
            select(
                exists().where(
                    d.user_id == user_id,
                    d.device_id == device_id,
                    d.permission_id == permission,
                )
            )
        )
    )
