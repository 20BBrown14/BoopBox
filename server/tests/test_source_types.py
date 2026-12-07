"""Source type metadata, settings validation and /api/source-types."""

import pytest

from app.errors import ApiError, ErrorCode
from app.sources import (
    FakeSource,
    SettingField,
    SourceType,
    selectable_source_types,
    source_type,
    validate_settings,
)
from app.sources.registry import encode_settings
from tests.conftest import member_headers, owner_headers

EXAMPLE = SourceType(
    name="example",
    build=lambda row, secret, options: FakeSource(),
    settings=(
        SettingField(key="library", max_length=8, required=True),
        SettingField(key="user_id", max_length=8),
    ),
)


def _problem(raw: dict, source=EXAMPLE) -> tuple[str | None, str | None]:
    with pytest.raises(ApiError) as caught:
        validate_settings(source, raw)
    assert caught.value.code is ErrorCode.invalid_request
    return caught.value.field, caught.value.message


def test_cleans_and_keeps_declared_order():
    assert list(
        validate_settings(
            EXAMPLE, {"user_id": " u1 ", "library": "Mu\u0301sic"}
        ).items()
    ) == [("library", "M\u00fasic"), ("user_id", "u1")]


def test_blank_optional_values_are_left_out():
    assert validate_settings(EXAMPLE, {"library": "a", "user_id": "   "}) == {
        "library": "a"
    }
    assert validate_settings(EXAMPLE, {"library": "a"}) == {"library": "a"}


@pytest.mark.parametrize(
    ("raw", "field"),
    [
        ({}, "settings.library"),
        ({"library": "  "}, "settings.library"),
        ({"library": "a", "extra": "x"}, "settings.extra"),
        ({"library": "123456789"}, "settings.library"),
        ({"library": "a", "user_id": "123456789"}, "settings.user_id"),
        ({"library": "a\nb"}, "settings.library"),
        ({"library": "a", "user_id": "a\u2028b"}, "settings.user_id"),
    ],
)
def test_problems_name_the_setting(raw, field):
    assert _problem(raw)[0] == field


def test_the_whole_object_has_a_length_limit():
    wide = SourceType(
        name="wide",
        build=EXAMPLE.build,
        settings=tuple(SettingField(key=f"k{i}", max_length=2000) for i in range(3)),
    )
    fits = {"k0": "x" * 2000, "k1": "x" * 2000}
    assert len(encode_settings(validate_settings(wide, fits))) <= 4096

    field, message = _problem({**fits, "k2": "x" * 100}, wide)
    assert field == "settings"
    assert "4096" in message


def test_the_limit_counts_characters_not_escapes():
    wide = SourceType(
        name="wide",
        build=EXAMPLE.build,
        settings=(SettingField(key="k", max_length=4000),),
    )
    assert validate_settings(wide, {"k": "\u00e9" * 4000}) == {"k": "\u00e9" * 4000}


def test_jellyfin_type():
    jellyfin = source_type("jellyfin")
    assert jellyfin is not None
    assert jellyfin.secret_required is True
    assert jellyfin.selectable is True
    assert jellyfin.settings == (
        SettingField(key="user_id", max_length=64, required=True),
    )


def test_fake_is_registered_but_not_selectable():
    fake = source_type("fake")
    assert fake is not None
    assert fake.selectable is False
    assert "fake" not in [t.name for t in selectable_source_types()]


def test_lists_selectable_types(client):
    r = client.get("/api/source-types", headers=owner_headers(client))
    assert r.status_code == 200
    assert r.json() == [
        {
            "name": "jellyfin",
            "secret_required": True,
            "settings": [{"key": "user_id", "required": True, "max_length": 64}],
        }
    ]


def test_sources_manage_may_list(client):
    r = client.get(
        "/api/source-types", headers=member_headers(client, "sources.manage")
    )
    assert r.status_code == 200


@pytest.mark.parametrize("permissions", [(), ("mappings.edit",)])
def test_others_may_not(client, permissions):
    r = client.get("/api/source-types", headers=member_headers(client, *permissions))
    assert r.status_code == 403
    assert r.json()["code"] == "forbidden"


def test_requires_login(client):
    assert client.get("/api/source-types").status_code == 401
