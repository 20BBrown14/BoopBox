"""Where a source keeps what it has learned about its items. Keys are
lowercased ids."""

from typing import Protocol

from app.db import source_items
from app.db.engine import Database
from app.db.source_items import CachedItem
from app.db.timestamps import timestamp

__all__ = ["CachedItem", "DbItemCache", "ItemCache", "MemoryItemCache"]


class ItemCache(Protocol):
    async def get(self, item_ids: list[str]) -> dict[str, CachedItem]: ...

    async def put(self, items: dict[str, CachedItem]) -> None:
        """The type is always written; `etag` and `has_audio` only when set."""
        ...

    async def drop(self, item_id: str) -> None: ...


class MemoryItemCache:
    """For a source built outside the registry, as in unit tests."""

    def __init__(self) -> None:
        self.items: dict[str, CachedItem] = {}

    async def get(self, item_ids: list[str]) -> dict[str, CachedItem]:
        keys = {i.lower() for i in item_ids}
        return {k: self.items[k] for k in keys if k in self.items}

    async def put(self, items: dict[str, CachedItem]) -> None:
        for item_id, item in items.items():
            key = item_id.lower()
            old = self.items.get(key) or CachedItem(item.type)
            self.items[key] = CachedItem(
                type=item.type,
                etag=old.etag if item.etag is None else item.etag,
                has_audio=old.has_audio if item.has_audio is None else item.has_audio,
            )

    async def drop(self, item_id: str) -> None:
        self.items.pop(item_id.lower(), None)


class DbItemCache:
    """`source_items` rows for one source, so answers survive restarts."""

    def __init__(self, db: Database, source_id: int) -> None:
        self._db = db
        self._source_id = source_id

    async def get(self, item_ids: list[str]) -> dict[str, CachedItem]:
        async with self._db.read() as conn:
            return await source_items.get_items(conn, self._source_id, item_ids)

    async def put(self, items: dict[str, CachedItem]) -> None:
        if not items:
            return
        async with self._db.write() as conn:
            await source_items.put_items(conn, self._source_id, items, timestamp())

    async def drop(self, item_id: str) -> None:
        async with self._db.write() as conn:
            await source_items.drop_item(conn, self._source_id, item_id)
