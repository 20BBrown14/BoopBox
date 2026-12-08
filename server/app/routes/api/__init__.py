"""Human-facing routes. Box-facing routes stay at the root."""

from fastapi import APIRouter

from app.routes.api.auth import router as auth_router
from app.routes.api.devices import router as devices_router
from app.routes.api.invites import router as invites_router
from app.routes.api.mappings import router as mappings_router
from app.routes.api.me import router as me_router
from app.routes.api.ota import router as ota_router
from app.routes.api.permissions import router as permissions_router
from app.routes.api.server_settings import router as server_settings_router
from app.routes.api.source_types import router as source_types_router
from app.routes.api.sources import router as sources_router
from app.routes.api.tags import router as tags_router
from app.routes.api.users import router as users_router

api_router = APIRouter(prefix="/api")
api_router.include_router(auth_router)
api_router.include_router(devices_router)
api_router.include_router(invites_router)
api_router.include_router(mappings_router)
api_router.include_router(me_router)
api_router.include_router(ota_router)
api_router.include_router(permissions_router)
api_router.include_router(server_settings_router)
api_router.include_router(source_types_router)
api_router.include_router(sources_router)
api_router.include_router(tags_router)
api_router.include_router(users_router)

__all__ = ["api_router"]
