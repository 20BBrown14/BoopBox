"""Device routes for the UI. Reads follow device visibility; writes need
`devices.manage`; commands need the permission the registry names."""

import logging
from dataclasses import asdict
from typing import Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field, ValidationError

from app.auth import require_permission, require_user
from app.commands import REGISTRY
from app.db import devices
from app.db.sorting import Sort
from app.db.timestamps import timestamp
from app.db.users import AuthUser
from app.devices import device_id_problem, new_device_secret
from app.errors import ApiError, ErrorCode
from app.mqtt import MqttNotConnected
from app.mqtt.status import StatusStore, StoredStatus
from app.permissions import can
from app.routes.api.pagination import Page, PageParams, page_params
from app.routes.api.sorting import sort_params
from app.security import hash_secret
from app.validation import clean, length_problem, require, single_line_problem

TEXT_MAX = 64

log = logging.getLogger(__name__)

_require_manage = require_permission("devices.manage")
_sort = sort_params("DeviceSort", ["id", "name", "last_seen_at"])

router = APIRouter()


class DeviceStatusOut(BaseModel):
    online: bool
    player: Literal["idle", "playing", "paused"] | None
    volume: float | None
    muted: bool | None
    slug: str | None
    pos: int | None
    battery: int | None
    rssi: int | None
    uptime: int | None
    commands: list[str]
    reported_at: str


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
    status: DeviceStatusOut | None


class DevicePage(Page[DeviceOut]):
    pass


class DeviceCreate(BaseModel):
    id: str
    friendly_name: str | None = None
    mqtt_account: str | None = None


class DeviceCreated(BaseModel):
    device: DeviceOut
    ota_secret: str
    device_token: str


class DeviceUpdate(BaseModel):
    # Absent leaves a field alone; null or "" clears a text field.
    friendly_name: str | None = None
    mqtt_account: str | None = None
    revoked: bool = Field(default=None)


class SecretOut(BaseModel):
    secret: str


class CommandIn(BaseModel):
    name: str
    args: dict[str, object] = Field(default_factory=dict)


def _text(raw: str | None, field: str) -> str:
    """The cleaned value, or "" for none."""
    value = clean(raw or "")
    require(single_line_problem(value) or length_problem(value, 0, TEXT_MAX), field)
    return value


async def _summary(conn, device_id: str) -> devices.DeviceSummary:
    device = await devices.get_summary(conn, device_id)
    if device is None:
        raise ApiError(ErrorCode.not_found)
    return device


def _status_out(stored: StoredStatus | None) -> DeviceStatusOut | None:
    if stored is None:
        return None
    fields = stored.status.model_dump(exclude={"v"})
    fields["commands"] = fields["commands"] or []
    return DeviceStatusOut(**fields, reported_at=stored.reported_at)


def _statuses(request: Request) -> StatusStore:
    return request.app.state.mqtt.statuses


def _out(device: devices.DeviceSummary, statuses: StatusStore) -> DeviceOut:
    return DeviceOut(**asdict(device), status=_status_out(statuses.get(device.id)))


@router.get("/devices")
async def list_devices(
    request: Request,
    user: AuthUser = Depends(require_user),  # noqa: B008
    page: PageParams = Depends(page_params),  # noqa: B008
    sort: Sort = Depends(_sort),  # noqa: B008
) -> DevicePage:
    async with request.app.state.db.read() as conn:
        if await can(conn, user, "device.view"):
            total = await devices.count_all(conn)
            rows = await devices.list_all(
                conn, limit=page.limit, offset=page.offset, sort=sort
            )
        else:
            total = await devices.count_for_user(conn, user.id)
            rows = await devices.list_for_user(
                conn, user.id, limit=page.limit, offset=page.offset, sort=sort
            )
    return DevicePage(
        items=[_out(row, _statuses(request)) for row in rows],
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
        return _out(await _summary(conn, device_id), _statuses(request))


@router.post("/devices", status_code=201)
async def create_device(
    request: Request,
    response: Response,
    body: DeviceCreate,
    actor: AuthUser = Depends(_require_manage),  # noqa: B008
) -> DeviceCreated:
    """The secrets are only ever in this response."""
    device_id = clean(body.id)
    require(device_id_problem(device_id), "id")
    friendly_name = _text(body.friendly_name, "friendly_name") or None
    mqtt_account = _text(body.mqtt_account, "mqtt_account") or None
    ota_secret, device_token = new_device_secret(), new_device_secret()
    async with request.app.state.db.write() as conn:
        try:
            await devices.create(
                conn,
                device_id,
                friendly_name,
                mqtt_account,
                hash_secret(ota_secret),
                hash_secret(device_token),
                actor.id,
                timestamp(),
            )
        except devices.DeviceIdTaken:
            raise ApiError(ErrorCode.conflict, "id is taken", field="id") from None
        device = await _summary(conn, device_id)
    response.headers["Cache-Control"] = "no-store"
    return DeviceCreated(
        device=_out(device, _statuses(request)),
        ota_secret=ota_secret,
        device_token=device_token,
    )


@router.patch("/devices/{device_id}")
async def update_device(
    request: Request,
    device_id: str,
    body: DeviceUpdate,
    actor: AuthUser = Depends(_require_manage),  # noqa: B008
) -> DeviceOut:
    sent = body.model_fields_set
    changes = devices.DeviceChanges(
        friendly_name=_text(body.friendly_name, "friendly_name")
        if "friendly_name" in sent
        else None,
        mqtt_account=_text(body.mqtt_account, "mqtt_account")
        if "mqtt_account" in sent
        else None,
        revoked=body.revoked if "revoked" in sent else None,
    )
    async with request.app.state.db.write() as conn:
        await _summary(conn, device_id)
        await devices.update_device(conn, device_id, changes, actor.id, timestamp())
        return _out(await _summary(conn, device_id), _statuses(request))


@router.delete("/devices/{device_id}", status_code=204)
async def delete_device(
    request: Request,
    device_id: str,
    actor: AuthUser = Depends(_require_manage),  # noqa: B008
) -> Response:
    async with request.app.state.db.write() as conn:
        await _summary(conn, device_id)
        await devices.soft_delete(conn, device_id, actor.id, timestamp())
    await request.app.state.mqtt.clear_status(device_id)
    return Response(status_code=204)


async def _regenerate(request, response, device_id, actor, setter) -> SecretOut:
    secret = new_device_secret()
    async with request.app.state.db.write() as conn:
        await _summary(conn, device_id)
        await setter(conn, device_id, hash_secret(secret), actor.id, timestamp())
    response.headers["Cache-Control"] = "no-store"
    return SecretOut(secret=secret)


@router.post("/devices/{device_id}/ota-secret")
async def regenerate_ota_secret(
    request: Request,
    response: Response,
    device_id: str,
    actor: AuthUser = Depends(_require_manage),  # noqa: B008
) -> SecretOut:
    """Replaces the old secret, which stops working at once."""
    return await _regenerate(
        request, response, device_id, actor, devices.set_ota_secret_hash
    )


@router.post("/devices/{device_id}/device-token")
async def regenerate_device_token(
    request: Request,
    response: Response,
    device_id: str,
    actor: AuthUser = Depends(_require_manage),  # noqa: B008
) -> SecretOut:
    """Replaces the old token, which stops working at once."""
    return await _regenerate(
        request, response, device_id, actor, devices.set_device_token_hash
    )


@router.post("/devices/{device_id}/commands", status_code=202)
async def send_command(
    request: Request,
    device_id: str,
    body: CommandIn,
    actor: AuthUser = Depends(require_user),  # noqa: B008
) -> Response:
    """202 means only that it was sent; the box's next status shows the effect."""
    command = REGISTRY.get(body.name)
    if command is None:
        raise ApiError(ErrorCode.invalid_request, "unknown command", field="name")
    async with request.app.state.db.read() as conn:
        # Before the existence check, so it doesn't reveal which ids exist.
        if not await can(conn, actor, command.permission, device_id):
            raise ApiError(ErrorCode.forbidden)
        device = await devices.get(conn, device_id)
    if device is None:
        raise ApiError(ErrorCode.not_found)
    if device.revoked:
        raise ApiError(
            ErrorCode.invalid_request, "the box is revoked", field="device_id"
        )
    try:
        args = command.args.model_validate(body.args)
    except ValidationError:
        raise ApiError(ErrorCode.invalid_request, field="args") from None

    mqtt = request.app.state.mqtt
    stored = mqtt.statuses.get(device.id)
    if stored is None or not stored.status.online:
        raise ApiError(ErrorCode.device_offline)
    if command.name not in (stored.status.commands or []):
        raise ApiError(ErrorCode.command_unsupported)
    try:
        await mqtt.send_device_cmd(device.id, command.build(args))
    except MqttNotConnected:
        raise ApiError(ErrorCode.mqtt_unavailable) from None
    log.info("user %s sent %s to %s", actor.id, command.name, device.id)
    return Response(status_code=202)
