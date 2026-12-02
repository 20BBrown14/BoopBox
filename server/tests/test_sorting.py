import pytest
from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy import (
    Column,
    Integer,
    MetaData,
    Table,
    Text,
    create_engine,
    func,
    insert,
    select,
)

from app.db.sorting import Sort, apply_sort
from app.main import create_app
from app.routes.api.sorting import sort_params

metadata = MetaData()
things = Table(
    "things",
    metadata,
    Column("id", Integer, primary_key=True),
    Column("name", Text, nullable=False),
    Column("seen_at", Text),
)
COLUMNS = {"name": func.lower(things.c.name), "seen_at": things.c.seen_at}

ROWS = [
    (1, "beta", "2026-01-02"),
    (2, "Alpha", None),
    (3, "alpha", "2026-01-01"),
    (4, "gamma", "2026-01-02"),
    (5, "Beta", None),
]


@pytest.fixture(scope="module")
def conn():
    engine = create_engine("sqlite://")
    metadata.create_all(engine)
    with engine.connect() as c:
        c.execute(
            insert(things),
            [{"id": i, "name": n, "seen_at": s} for i, n, s in ROWS],
        )
        yield c


def _ids(conn, sort: Sort, *, limit=None, offset=0) -> list[int]:
    stmt = apply_sort(select(things.c.id), sort, COLUMNS, things.c.id)
    if limit is not None:
        stmt = stmt.limit(limit).offset(offset)
    return list(conn.scalars(stmt))


@pytest.mark.parametrize(
    ("sort", "expected"),
    [
        (Sort(), [1, 2, 3, 4, 5]),
        (Sort("id", descending=True), [5, 4, 3, 2, 1]),
        (Sort("name"), [2, 3, 1, 5, 4]),
        (Sort("name", descending=True), [4, 5, 1, 3, 2]),
        (Sort("seen_at"), [3, 1, 4, 2, 5]),
        (Sort("seen_at", descending=True), [4, 1, 3, 5, 2]),
    ],
)
def test_order(conn, sort, expected):
    assert _ids(conn, sort) == expected


def test_nulls_last_both_ways(conn):
    for descending in (False, True):
        assert _ids(conn, Sort("seen_at", descending))[-2:] in ([2, 5], [5, 2])


def test_pages_split_ties_without_overlap(conn):
    sort = Sort("name")
    pages = [_ids(conn, sort, limit=2, offset=offset) for offset in (0, 2, 4)]
    assert [i for page in pages for i in page] == _ids(conn, sort)


def test_fields_must_include_id():
    with pytest.raises(ValueError, match="id"):
        sort_params("BadSort", ["name"])


@pytest.fixture
def client(env):
    app = create_app()

    @app.get("/api/_test/sorted")
    async def _sorted(
        sort: Sort = Depends(sort_params("ThingSort", ["id", "name"])),  # noqa: B008
    ):
        return {"field": sort.field, "descending": sort.descending}

    with TestClient(app) as c:
        yield c


def test_defaults(client):
    r = client.get("/api/_test/sorted")
    assert r.json() == {"field": "id", "descending": False}


def test_parses_field_and_order(client):
    r = client.get("/api/_test/sorted", params={"sort": "name", "order": "desc"})
    assert r.json() == {"field": "name", "descending": True}


@pytest.mark.parametrize(
    ("params", "field"),
    [({"sort": "seen_at"}, "sort"), ({"order": "sideways"}, "order")],
)
def test_unknown_values_are_invalid_request(client, params, field):
    r = client.get("/api/_test/sorted", params=params)
    assert r.status_code == 422
    assert r.json()["code"] == "invalid_request"
    assert r.json()["field"] == field


def test_enum_is_named_in_openapi(client):
    schema = client.app.openapi()
    params = schema["paths"]["/api/_test/sorted"]["get"]["parameters"]
    refs = {p["name"]: p["schema"].get("$ref") for p in params}
    assert refs == {
        "sort": "#/components/schemas/ThingSort",
        "order": "#/components/schemas/SortOrder",
    }
    assert schema["components"]["schemas"]["ThingSort"]["enum"] == ["id", "name"]
