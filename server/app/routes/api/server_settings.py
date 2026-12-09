"""Server settings routes. All need `server_settings.manage`."""

from dataclasses import asdict
from typing import Any

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel

from app.auth import require_permission
from app.db.users import AuthUser
from app.errors import ApiError, ErrorCode
from app.settings import SettingError, SettingInfo

_require_manage = require_permission("server_settings.manage")

router = APIRouter()


class SettingInfoOut(BaseModel):
    key: str
    kind: str
    # Typed by `kind`. Always null for secrets.
    value: Any
    default: Any
    is_default: bool
    minimum: int | None
    maximum: int | None
    min_length: int
    max_length: int | None
    choices: list[str]
    secret: bool
    is_set: bool
    env_name: str
    overridden_by_env: bool
    editable: bool
    restart_required: bool


class SettingValue(BaseModel):
    value: Any


def _out(info: SettingInfo) -> SettingInfoOut:
    return SettingInfoOut(**asdict(info))


@router.get("/server-settings")
async def list_server_settings(
    request: Request,
    response: Response,
    _: AuthUser = Depends(_require_manage),  # noqa: B008
) -> list[SettingInfoOut]:
    response.headers["Cache-Control"] = "no-store"
    return [_out(info) for info in await request.app.state.settings.describe()]


@router.put("/server-settings/{key}")
async def put_server_setting(
    request: Request,
    response: Response,
    key: str,
    body: SettingValue,
    actor: AuthUser = Depends(_require_manage),  # noqa: B008
) -> SettingInfoOut:
    try:
        info = await request.app.state.settings.put(key, body.value, actor.id)
    except KeyError:
        raise ApiError(ErrorCode.not_found) from None
    except SettingError as err:
        raise ApiError(ErrorCode.invalid_request, str(err), field="value") from None
    response.headers["Cache-Control"] = "no-store"
    return _out(info)


@router.delete("/server-settings/{key}")
async def reset_server_setting(
    request: Request,
    response: Response,
    key: str,
    actor: AuthUser = Depends(_require_manage),  # noqa: B008
) -> SettingInfoOut:
    """Back to the default. Deletes the stored value."""
    try:
        info = await request.app.state.settings.reset(key, actor.id)
    except KeyError:
        raise ApiError(ErrorCode.not_found) from None
    except SettingError as err:
        raise ApiError(ErrorCode.invalid_request, str(err)) from None
    response.headers["Cache-Control"] = "no-store"
    return _out(info)
