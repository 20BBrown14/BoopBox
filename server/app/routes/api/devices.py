"""Device read routes for the UI."""

from dataclasses import asdict

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel

from app.auth import require_permission, require_user
from app.db import devices
from app.db.users import AuthUser
from app.errors import ApiError, ErrorCode
from app.permissions import can
from app.routes.api.pagination import Page, PageParams, page_params

router = APIRouter()


class DeviceOut(BaseModel):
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


class DevicePage(Page[DeviceOut]):
    pass


@router.get("/devices")
async def list_devices(
    request: Request,
    user: AuthUser = Depends(require_user),  # noqa: B008
    page: PageParams = Depends(page_params),  # noqa: B008
) -> DevicePage:
    async with request.app.state.db.read() as conn:
        if await can(conn, user, "device.view"):
            total = await devices.count_all(conn)
            rows = await devices.list_all(conn, limit=page.limit, offset=page.offset)
        else:
            total = await devices.count_for_user(conn, user.id)
            rows = await devices.list_for_user(
                conn, user.id, limit=page.limit, offset=page.offset
            )
    return DevicePage(
        items=[DeviceOut(**asdict(row)) for row in rows],
        total=total,
        limit=page.limit,
        offset=page.offset,
    )


@router.get(
    "/devices/{device_id}",
    # Checked before the lookup, so an unknown id is 403 to non-holders.
    dependencies=[Depends(require_permission("device.view", device_param="device_id"))],
)
async def get_device(request: Request, device_id: str) -> DeviceOut:
    async with request.app.state.db.read() as conn:
        device = await devices.get_summary(conn, device_id)
    if device is None:
        raise ApiError(ErrorCode.not_found)
    return DeviceOut(**asdict(device))
