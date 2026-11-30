"""GET /api/permissions: what the grant editor needs to draw itself."""

from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel

from app.auth import require_permission
from app.db import devices
from app.permissions import CATALOG

router = APIRouter(dependencies=[Depends(require_permission("users.manage"))])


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
