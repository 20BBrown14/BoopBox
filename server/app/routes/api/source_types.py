"""The source types a user can add. Labels and help text live in the UI."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.auth import require_permission
from app.sources import selectable_source_types

router = APIRouter()


class SettingFieldOut(BaseModel):
    key: str
    required: bool
    max_length: int


class SourceTypeOut(BaseModel):
    name: str
    secret_required: bool
    settings: list[SettingFieldOut]


@router.get(
    "/source-types",
    dependencies=[Depends(require_permission("sources.manage"))],
)
async def list_source_types() -> list[SourceTypeOut]:
    return [
        SourceTypeOut(
            name=t.name,
            secret_required=t.secret_required,
            settings=[
                SettingFieldOut(key=f.key, required=f.required, max_length=f.max_length)
                for f in t.settings
            ],
        )
        for t in selectable_source_types()
    ]
