"""The permission catalog and per-user grants. Everything here needs
`users.manage`."""

from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field

from app.auth import require_permission
from app.db import devices, users
from app.db import permissions as grant_rows
from app.db.timestamps import timestamp
from app.db.users import AuthUser
from app.errors import ApiError, ErrorCode
from app.permissions import CATALOG

_require_manage = require_permission("users.manage")

router = APIRouter(dependencies=[Depends(_require_manage)])

DEVICE_VIEW = "device.view"
# Granted on a device, these need view there or everywhere.
NEEDS_VIEW = ("device.control", "device.manage")


class PermissionOut(BaseModel):
    id: str
    scope: Literal["global", "device", "both"]


class GrantableDeviceOut(BaseModel):
    id: str
    friendly_name: str | None
    revoked: bool


class PermissionCatalogOut(BaseModel):
    permissions: list[PermissionOut]
    devices: list[GrantableDeviceOut]


class GrantsIn(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    global_: list[str] = Field(alias="global")
    devices: dict[str, list[str]]


class UserGrantsOut(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    is_owner: bool
    global_: list[str] = Field(alias="global")
    devices: dict[str, list[str]]


@router.get("/permissions")
async def permission_catalog(request: Request) -> PermissionCatalogOut:
    """Every live device is listed, not only those the caller can view, so a
    `users.manage` holder can grant on any of them."""
    async with request.app.state.db.read() as conn:
        rows = await devices.list_names(conn)
    return PermissionCatalogOut(
        permissions=[
            PermissionOut(id=perm_id, scope=scope)
            for perm_id, (scope, _) in CATALOG.items()
        ],
        devices=[
            GrantableDeviceOut(
                id=row.id, friendly_name=row.friendly_name, revoked=row.revoked
            )
            for row in rows
        ],
    )


async def _existing(conn, user_id: int) -> users.UserDetail:
    user = await users.get_user(conn, user_id, timestamp())
    if user is None:
        raise ApiError(ErrorCode.not_found)
    return user


def _out(is_owner: bool, grants: grant_rows.Grants) -> UserGrantsOut:
    """The owner's access is implicit, so it reads as the whole catalog, as
    /api/me does."""
    if is_owner:
        return UserGrantsOut(is_owner=True, global_=sorted(CATALOG), devices={})
    return UserGrantsOut(
        is_owner=False,
        global_=sorted(grants.global_ids),
        devices={
            device_id: sorted(ids) for device_id, ids in sorted(grants.devices.items())
        },
    )


def _invalid(message: str, field: str) -> ApiError:
    return ApiError(ErrorCode.invalid_request, message, field=field)


def _check(
    global_ids: set[str], device_grants: dict[str, set[str]], live: set[str]
) -> None:
    """Each rule runs over the whole body before the next, so the first error
    reported is from the earliest rule that fails."""
    for perm_id in sorted(global_ids):
        if perm_id not in CATALOG:
            raise _invalid(f"unknown permission {perm_id!r}", "global")
    for device_id, ids in device_grants.items():
        for perm_id in sorted(ids):
            if perm_id not in CATALOG:
                raise _invalid(
                    f"unknown permission {perm_id!r}", f"devices.{device_id}"
                )

    for perm_id in sorted(global_ids):
        if CATALOG[perm_id][0] == "device":
            raise _invalid(f"{perm_id} can only be granted on a device", "global")
    for device_id, ids in device_grants.items():
        for perm_id in sorted(ids):
            if CATALOG[perm_id][0] == "global":
                raise _invalid(
                    f"{perm_id} can't be granted on a device", f"devices.{device_id}"
                )

    for device_id in device_grants:
        if device_id not in live:
            raise _invalid("unknown device", f"devices.{device_id}")

    views_everywhere = DEVICE_VIEW in global_ids
    for device_id, ids in device_grants.items():
        if DEVICE_VIEW in ids or views_everywhere:
            continue
        for perm_id in NEEDS_VIEW:
            if perm_id in ids:
                raise _invalid(
                    f"{perm_id} needs {DEVICE_VIEW} on the same device",
                    f"devices.{device_id}",
                )


@router.get("/users/{user_id}/permissions")
async def get_user_permissions(request: Request, user_id: int) -> UserGrantsOut:
    async with request.app.state.db.read() as conn:
        user = await _existing(conn, user_id)
        grants = await grant_rows.list_grants(conn, user_id)
    return _out(user.is_owner, grants)


@router.put("/users/{user_id}/permissions")
async def put_user_permissions(
    request: Request,
    user_id: int,
    body: GrantsIn,
    actor: AuthUser = Depends(_require_manage),  # noqa: B008
) -> UserGrantsOut:
    """Takes effect on the target's next request: grants are read per request,
    so no token bump is needed."""
    global_ids = set(body.global_)
    # Sorted so the error for a multi-device body is the same every time.
    device_grants = {
        device_id: set(ids) for device_id, ids in sorted(body.devices.items())
    }
    async with request.app.state.db.write() as conn:
        user = await _existing(conn, user_id)
        if user.is_owner:
            raise ApiError(
                ErrorCode.invalid_request, "the owner's permissions can't be changed"
            )
        if user.id == actor.id:
            raise ApiError(
                ErrorCode.invalid_request, "you can't change your own permissions"
            )
        live = {row.id for row in await devices.list_names(conn)}
        _check(global_ids, device_grants, live)
        await grant_rows.replace_grants(
            conn, user_id, global_ids, device_grants, actor.id, timestamp()
        )
        grants = await grant_rows.list_grants(conn, user_id)
    return _out(False, grants)
