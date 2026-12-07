from app.sources.fake import FakeSource, _build_fake
from app.sources.jellyfin import JellyfinSource, _build_jellyfin
from app.sources.registry import (
    SettingField,
    SourceRegistry,
    SourceType,
    known_source_types,
    register_source_type,
    selectable_source_types,
    source_type,
    validate_settings,
)

register_source_type(SourceType(name="fake", build=_build_fake))
register_source_type(
    SourceType(
        name="jellyfin",
        build=_build_jellyfin,
        settings=(SettingField(key="user_id", max_length=64, required=True),),
        secret_required=True,
        selectable=True,
    )
)

__all__ = [
    "FakeSource",
    "JellyfinSource",
    "SettingField",
    "SourceRegistry",
    "SourceType",
    "known_source_types",
    "register_source_type",
    "selectable_source_types",
    "source_type",
    "validate_settings",
]
