"""/api/sources: list, detail, create, update, secret, delete and check."""

import pytest

from app.crypto import DecryptError, Keyring, source_aad
from app.errors import ErrorCode
from app.sources import FakeSource, SourceType, register_source_type
from app.types.source import SourceError
from tests.conftest import (
    add_entry,
    add_mapping,
    add_source,
    member_headers,
    owner_headers,
    query,
    run_sql,
)

SOURCE_FIELDS = {
    "id",
    "type",
    "name",
    "base_url",
    "settings",
    "enabled",
    "secret_set",
    "entry_count",
    "seed",
    "created_at",
    "updated_at",
}

API_KEY = "jellyfin-api-key-0123456789"
NEW_KEY = "jellyfin-api-key-replaced"

NEW_SOURCE = {
    "type": "jellyfin",
    "name": "Home",
    "base_url": "HTTP://JF.local:8096/",
    "settings": {"user_id": "u1"},
    "secret": API_KEY,
}


def _keyring(env) -> Keyring:
    return Keyring.from_env(env)


def _ciphertext(client, source_id: int) -> str | None:
    rows = query(
        client.db_path,
        "SELECT secret_encrypted FROM media_sources WHERE id = ?",
        (source_id,),
    )
    return rows[0][0]


def _create(client, headers, **overrides):
    return client.post(
        "/api/sources", json={**NEW_SOURCE, **overrides}, headers=headers
    )


def _assert_error(r, status, code, field=None):
    assert r.status_code == status, r.text
    assert r.json()["code"] == code
    assert r.json().get("field") == field


# Permissions


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("get", "/api/sources"),
        ("get", "/api/sources/1"),
        ("post", "/api/sources"),
        ("patch", "/api/sources/1"),
        ("put", "/api/sources/1/secret"),
        ("delete", "/api/sources/1"),
        ("post", "/api/sources/1/check"),
    ],
)
def test_requires_login(client, method, path):
    assert getattr(client, method)(path).status_code == 401


@pytest.mark.parametrize("permission", ["sources.manage", "mappings.edit"])
def test_either_permission_may_read(client, permission):
    add_source(client.db_path, 1)
    headers = member_headers(client, permission)
    assert client.get("/api/sources", headers=headers).status_code == 200
    assert client.get("/api/sources/1", headers=headers).status_code == 200


def test_neither_may_read(client):
    add_source(client.db_path, 1)
    headers = member_headers(client, "device.view")
    _assert_error(client.get("/api/sources", headers=headers), 403, "forbidden")
    _assert_error(client.get("/api/sources/1", headers=headers), 403, "forbidden")


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("post", "/api/sources", NEW_SOURCE),
        ("patch", "/api/sources/1", {"name": "x"}),
        ("put", "/api/sources/1/secret", {"secret": "x"}),
        ("delete", "/api/sources/1", None),
        ("post", "/api/sources/1/check", None),
    ],
)
def test_mappings_edit_may_not_write(client, method, path, body):
    add_source(client.db_path, 1)
    headers = member_headers(client, "mappings.edit")
    kwargs = {"headers": headers}
    if body is not None:
        kwargs["json"] = body
    r = client.request(method.upper(), path, **kwargs)
    _assert_error(r, 403, "forbidden")


def test_sources_manage_may_write(client):
    headers = member_headers(client, "sources.manage")
    r = _create(client, headers)
    assert r.status_code == 201, r.text
    source_id = r.json()["id"]
    assert (
        client.patch(
            f"/api/sources/{source_id}", json={"name": "Den"}, headers=headers
        ).status_code
        == 200
    )
    assert query(
        client.db_path,
        "SELECT created_by, updated_by FROM media_sources WHERE id = ?",
        (source_id,),
    ) == [(2, 2)]


# Create


def test_create(client, env):
    r = _create(client, owner_headers(client))
    assert r.status_code == 201, r.text
    body = r.json()
    assert set(body) == SOURCE_FIELDS
    assert body | {"id": 0, "created_at": "", "updated_at": ""} == {
        "id": 0,
        "type": "jellyfin",
        "name": "Home",
        "base_url": "http://jf.local:8096",
        "settings": {"user_id": "u1"},
        "enabled": True,
        "secret_set": True,
        "entry_count": 0,
        "seed": None,
        "created_at": "",
        "updated_at": "",
    }
    assert API_KEY not in r.text
    assert client.seeder.calls == [("request", body["id"])]


def test_the_credential_is_bound_to_the_new_id(client, env):
    headers = owner_headers(client)
    _create(client, headers, name="First", base_url="http://a")
    source_id = _create(client, headers).json()["id"]
    sealed = _ciphertext(client, source_id)

    assert sealed is not None and API_KEY not in sealed
    keyring = _keyring(env)
    assert keyring.decrypt(sealed, source_aad(source_id)) == API_KEY
    with pytest.raises(DecryptError):
        keyring.decrypt(sealed, source_aad(source_id - 1))


def test_create_trims_the_credential(client, env):
    r = _create(client, owner_headers(client), secret=f"  {API_KEY}\t")
    source_id = r.json()["id"]
    sealed = _ciphertext(client, source_id)
    assert _keyring(env).decrypt(sealed, source_aad(source_id)) == API_KEY


@pytest.mark.parametrize(
    ("overrides", "field"),
    [
        ({"type": "fake"}, "type"),
        ({"type": "nope"}, "type"),
        ({"name": "  "}, "name"),
        ({"name": "x" * 65}, "name"),
        ({"name": "a\nb"}, "name"),
        ({"base_url": "jf.local"}, "base_url"),
        ({"base_url": "http://u:p@jf"}, "base_url"),
        ({"settings": {"other": "x"}}, "settings.other"),
        ({"settings": {"user_id": "x" * 65}}, "settings.user_id"),
        ({"secret": None}, "secret"),
        ({"secret": "   "}, "secret"),
        ({"secret": "x" * 1025}, "secret"),
        ({"secret": "a\nb"}, "secret"),
    ],
)
def test_create_validation(client, overrides, field):
    r = _create(client, owner_headers(client), **overrides)
    _assert_error(r, 422, "invalid_request", field)
    assert query(client.db_path, "SELECT count(*) FROM media_sources") == [(0,)]


def test_settings_must_be_strings(client):
    r = _create(client, owner_headers(client), settings={"user_id": 5})
    _assert_error(r, 422, "invalid_request", "settings.user_id")


@pytest.mark.parametrize("settings", [None, {}, {"user_id": "  "}])
def test_jellyfin_needs_a_user_id(client, settings):
    body = {k: v for k, v in NEW_SOURCE.items() if k != "settings"}
    if settings is not None:
        body["settings"] = settings
    r = client.post("/api/sources", json=body, headers=owner_headers(client))
    _assert_error(r, 422, "invalid_request", "settings.user_id")


@pytest.mark.parametrize(
    ("overrides", "field"),
    [
        ({"name": "home", "base_url": "http://other"}, "name"),
        ({"name": "Other", "base_url": "http://jf.local:8096"}, "base_url"),
    ],
)
def test_create_conflicts(client, overrides, field):
    headers = owner_headers(client)
    assert _create(client, headers).status_code == 201
    _assert_error(_create(client, headers, **overrides), 409, "conflict", field)
    assert query(client.db_path, "SELECT count(*) FROM media_sources") == [(1,)]


def test_a_failed_encrypt_leaves_no_row(client, monkeypatch):
    def broken(source_id, secret):
        raise RuntimeError("keyring down")

    monkeypatch.setattr(client.app.state.sources, "seal_secret", broken)
    headers = owner_headers(client)
    with pytest.raises(RuntimeError, match="keyring down"):
        _create(client, headers)
    assert query(client.db_path, "SELECT count(*) FROM media_sources") == [(0,)]


# Read


def test_list_sorts_and_pages(client):
    headers = owner_headers(client)
    for name, url in [
        ("beta", "http://b"),
        ("Alpha", "http://a"),
        ("gamma", "http://g"),
    ]:
        _create(client, headers, name=name, base_url=url)
    add_source(client.db_path, 9, deleted=True)

    def names(**params):
        r = client.get("/api/sources", params=params, headers=headers)
        assert r.status_code == 200
        return [s["name"] for s in r.json()["items"]], r.json()["total"]

    assert names() == (["beta", "Alpha", "gamma"], 3)
    assert names(sort="name") == (["Alpha", "beta", "gamma"], 3)
    assert names(sort="name", order="desc", limit=1, offset=1) == (["beta"], 3)
    _assert_error(
        client.get("/api/sources?sort=type", headers=headers),
        422,
        "invalid_request",
        "sort",
    )


def test_detail_and_entry_count(client):
    add_source(client.db_path, 1, secret_encrypted="sealed")
    add_mapping(client.db_path, 1, "boop/a")
    add_entry(client.db_path, 1, 1, 1, "x")
    add_entry(client.db_path, 2, 1, 1, "y")
    r = client.get("/api/sources/1", headers=owner_headers(client))
    assert r.status_code == 200
    assert r.json()["entry_count"] == 2
    assert r.json()["secret_set"] is True
    assert "sealed" not in r.text


@pytest.mark.parametrize("path", ["/api/sources/999", "/api/sources/9"])
def test_unknown_or_deleted_is_not_found(client, path):
    add_source(client.db_path, 9, deleted=True)
    _assert_error(client.get(path, headers=owner_headers(client)), 404, "not_found")


# Update


@pytest.fixture
def created(client):
    headers = owner_headers(client)
    r = _create(client, headers)
    assert r.status_code == 201, r.text
    return headers, r.json()["id"]


def test_update_fields(client, created):
    headers, source_id = created
    r = client.patch(
        f"/api/sources/{source_id}",
        json={"name": " Den ", "settings": {"user_id": "u2"}, "enabled": False},
        headers=headers,
    )
    assert r.status_code == 200, r.text
    assert (r.json()["name"], r.json()["settings"], r.json()["enabled"]) == (
        "Den",
        {"user_id": "u2"},
        False,
    )
    assert r.json()["base_url"] == "http://jf.local:8096"


def test_absent_fields_are_left_alone(client, created):
    headers, source_id = created
    r = client.patch(f"/api/sources/{source_id}", json={}, headers=headers)
    assert r.status_code == 200
    assert r.json()["settings"] == {"user_id": "u1"}


def test_the_same_url_needs_no_credential(client, created, env):
    headers, source_id = created
    r = client.patch(
        f"/api/sources/{source_id}",
        json={"base_url": "http://jf.local:8096/"},
        headers=headers,
    )
    assert r.status_code == 200, r.text
    sealed = _ciphertext(client, source_id)
    assert _keyring(env).decrypt(sealed, source_aad(source_id)) == API_KEY


@pytest.mark.parametrize("secret", [None, "", "  "])
def test_a_new_url_needs_a_new_credential(client, created, secret):
    headers, source_id = created
    body = {"base_url": "http://attacker.example"}
    if secret is not None:
        body["secret"] = secret
    r = client.patch(f"/api/sources/{source_id}", json=body, headers=headers)
    _assert_error(r, 422, "invalid_request", "secret")
    assert (
        client.get(f"/api/sources/{source_id}", headers=headers).json()["base_url"]
        == "http://jf.local:8096"
    )


def test_a_new_url_with_a_credential_saves_both(client, created, env):
    headers, source_id = created
    r = client.patch(
        f"/api/sources/{source_id}",
        json={"base_url": "https://jf.example", "secret": NEW_KEY},
        headers=headers,
    )
    assert r.status_code == 200, r.text
    assert r.json()["base_url"] == "https://jf.example"
    sealed = _ciphertext(client, source_id)
    assert _keyring(env).decrypt(sealed, source_aad(source_id)) == NEW_KEY
    assert NEW_KEY not in r.text


@pytest.mark.parametrize(
    ("body", "field"),
    [
        ({"name": ""}, "name"),
        ({"name": None}, "name"),
        ({"base_url": "ftp://jf"}, "base_url"),
        ({"settings": {"nope": "x"}}, "settings.nope"),
        ({"settings": {}}, "settings.user_id"),
        ({"enabled": None}, "enabled"),
        ({"secret": "a\nb"}, "secret"),
    ],
)
def test_update_validation(client, created, body, field):
    headers, source_id = created
    r = client.patch(f"/api/sources/{source_id}", json=body, headers=headers)
    _assert_error(r, 422, "invalid_request", field)


def test_update_conflicts(client, created):
    headers, source_id = created
    _create(client, headers, name="Other", base_url="http://other")
    r = client.patch(
        f"/api/sources/{source_id}", json={"name": "OTHER"}, headers=headers
    )
    _assert_error(r, 409, "conflict", "name")
    r = client.patch(
        f"/api/sources/{source_id}",
        json={"base_url": "http://other", "secret": NEW_KEY},
        headers=headers,
    )
    _assert_error(r, 409, "conflict", "base_url")
    sealed = _ciphertext(client, source_id)
    assert sealed is not None


def test_update_unknown_is_not_found(client):
    r = client.patch("/api/sources/999", json={}, headers=owner_headers(client))
    _assert_error(r, 404, "not_found")


# Secret


def test_replace_secret(client, created, env):
    headers, source_id = created
    r = client.put(
        f"/api/sources/{source_id}/secret", json={"secret": NEW_KEY}, headers=headers
    )
    assert r.status_code == 204
    assert r.text == ""
    sealed = _ciphertext(client, source_id)
    assert _keyring(env).decrypt(sealed, source_aad(source_id)) == NEW_KEY


@pytest.mark.parametrize("secret", ["", "   ", "x" * 1025])
def test_replace_secret_validation(client, created, secret):
    headers, source_id = created
    r = client.put(
        f"/api/sources/{source_id}/secret", json={"secret": secret}, headers=headers
    )
    _assert_error(r, 422, "invalid_request", "secret")


def test_replace_secret_unknown_is_not_found(client):
    r = client.put(
        "/api/sources/999/secret", json={"secret": "x"}, headers=owner_headers(client)
    )
    _assert_error(r, 404, "not_found")


# Delete


def test_delete(client, created):
    headers, source_id = created
    assert (
        client.delete(f"/api/sources/{source_id}", headers=headers).status_code == 204
    )
    assert query(
        client.db_path,
        "SELECT secret_encrypted, deleted_by FROM media_sources WHERE id = ?",
        (source_id,),
    ) == [(None, 1)]
    _assert_error(
        client.get(f"/api/sources/{source_id}", headers=headers), 404, "not_found"
    )
    _assert_error(
        client.delete(f"/api/sources/{source_id}", headers=headers), 404, "not_found"
    )


# Check


class _Checked(FakeSource):
    def __init__(self, failure: SourceError | None) -> None:
        super().__init__()
        self.failure = failure
        self.closed = False

    async def check(self) -> None:
        if self.failure is not None:
            raise self.failure

    async def aclose(self) -> None:
        self.closed = True


@pytest.fixture
def checked():
    built: list[_Checked] = []
    outcome: dict = {"failure": None}

    def build(row, secret, options, cache):
        source = _Checked(outcome["failure"])
        built.append(source)
        return source

    register_source_type(SourceType(name="checked", build=build))
    return built, outcome


def test_check_ok_on_a_disabled_source(client, checked):
    built, _ = checked
    add_source(client.db_path, 1, type="checked", enabled=False)
    r = client.post("/api/sources/1/check", headers=owner_headers(client))
    assert r.status_code == 200
    assert r.json() == {"ok": True, "code": None}
    assert built[-1].closed is True


def test_check_failure_has_no_detail(client, checked):
    built, outcome = checked
    outcome["failure"] = SourceError(
        ErrorCode.source_unavailable, log_detail="http://secret-host/ 401 key=abc"
    )
    add_source(client.db_path, 1, type="checked")
    r = client.post("/api/sources/1/check", headers=owner_headers(client))
    assert r.json() == {"ok": False, "code": "source_unavailable"}
    assert "secret-host" not in r.text
    assert built[-1].closed is True


def test_check_reports_a_build_failure(client):
    add_source(client.db_path, 1, type="no-such-type")
    run_sql(client.db_path, "UPDATE media_sources SET enabled = 0")
    r = client.post("/api/sources/1/check", headers=owner_headers(client))
    assert r.json() == {"ok": False, "code": "source_unavailable"}


def test_check_unknown_is_not_found(client):
    r = client.post("/api/sources/999/check", headers=owner_headers(client))
    _assert_error(r, 404, "not_found")


# Seeding


@pytest.mark.parametrize(
    ("body", "calls"),
    [
        ({"name": "Den"}, []),
        ({"settings": {"user_id": "u1"}}, []),
        ({"settings": {"user_id": "u2"}}, [("request", 1)]),
        ({"base_url": "http://elsewhere", "secret": NEW_KEY}, [("request", 1)]),
        ({"secret": NEW_KEY}, [("request", 1)]),
        ({"enabled": False}, [("pause", 1)]),
        ({"enabled": True}, []),
    ],
)
def test_update_triggers(client, created, body, calls):
    headers, source_id = created
    client.seeder.calls.clear()
    r = client.patch(f"/api/sources/{source_id}", json=body, headers=headers)
    assert r.status_code == 200, r.text
    assert client.seeder.calls == calls


def test_enabling_resumes_and_disabling_with_a_change_pauses(client, created):
    headers, source_id = created
    client.patch(f"/api/sources/{source_id}", json={"enabled": False}, headers=headers)
    client.seeder.calls.clear()
    client.patch(f"/api/sources/{source_id}", json={"enabled": True}, headers=headers)
    assert client.seeder.calls == [("enabled", source_id)]

    client.seeder.calls.clear()
    client.patch(
        f"/api/sources/{source_id}",
        json={"enabled": False, "settings": {"user_id": "u9"}},
        headers=headers,
    )
    assert client.seeder.calls == [("request", source_id), ("pause", source_id)]


def test_replacing_the_secret_and_deleting_trigger(client, created):
    headers, source_id = created
    client.seeder.calls.clear()
    client.put(
        f"/api/sources/{source_id}/secret", json={"secret": NEW_KEY}, headers=headers
    )
    client.delete(f"/api/sources/{source_id}", headers=headers)
    assert client.seeder.calls == [("request", source_id), ("forget", source_id)]


def test_a_failed_write_triggers_nothing(client, created):
    headers, source_id = created
    client.seeder.calls.clear()
    r = client.patch(
        f"/api/sources/{source_id}",
        json={"base_url": "http://elsewhere"},
        headers=headers,
    )
    assert r.status_code == 422
    assert client.seeder.calls == []


def test_reseed(client, created):
    headers, source_id = created
    client.seeder.calls.clear()
    r = client.post(f"/api/sources/{source_id}/seed", headers=headers)
    assert r.status_code == 202, r.text
    assert set(r.json()) == SOURCE_FIELDS
    assert client.seeder.calls == [("request", source_id)]


def test_reseed_needs_an_enabled_source(client, created):
    headers, source_id = created
    client.patch(f"/api/sources/{source_id}", json={"enabled": False}, headers=headers)
    client.seeder.calls.clear()
    r = client.post(f"/api/sources/{source_id}/seed", headers=headers)
    _assert_error(r, 409, "conflict")
    assert client.seeder.calls == []


def test_reseed_needs_sources_manage(client, created):
    _, source_id = created
    r = client.post(
        f"/api/sources/{source_id}/seed",
        headers=member_headers(client, "mappings.edit"),
    )
    _assert_error(r, 403, "forbidden")


def test_reseed_unknown_is_not_found(client):
    r = client.post("/api/sources/999/seed", headers=owner_headers(client))
    _assert_error(r, 404, "not_found")


def test_the_seed_is_in_detail_and_list(client, created):
    headers, source_id = created
    run_sql(
        client.db_path,
        "INSERT INTO source_seeds (source_id, state, started_at, items_done, "
        "items_total, retry_at, throttled_since) VALUES (?, 'running', ?, 5, 9, ?, ?)",
        (
            source_id,
            "2026-11-21T10:00:00.000Z",
            "2026-11-21T11:00:00.000Z",
            "2026-11-21T10:30:00.000Z",
        ),
    )
    expected = {
        "state": "running",
        "started_at": "2026-11-21T10:00:00.000Z",
        "finished_at": None,
        "items_done": 5,
        "items_total": 9,
        "retry_at": "2026-11-21T11:00:00.000Z",
        "error": None,
    }
    assert (
        client.get(f"/api/sources/{source_id}", headers=headers).json()["seed"]
        == expected
    )
    listed = client.get("/api/sources", headers=headers).json()["items"]
    assert [s["seed"] for s in listed] == [expected]
