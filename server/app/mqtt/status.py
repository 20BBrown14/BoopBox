"""The latest status report per box, in memory. The retained status topic
refills it after a restart, and the app runs one worker, so nothing is stored."""

from dataclasses import dataclass

from app.models import DeviceStatus


@dataclass(frozen=True)
class StoredStatus:
    status: DeviceStatus
    reported_at: str


class StatusStore:
    def __init__(self) -> None:
        self._latest: dict[str, StoredStatus] = {}

    def get(self, device_id: str) -> StoredStatus | None:
        return self._latest.get(device_id)

    def report(self, device_id: str, status: DeviceStatus, at: str) -> StoredStatus:
        """An offline report keeps the last known fields, so the last battery
        reading and the like outlive the box going away."""
        previous = self._latest.get(device_id)
        if not status.online and previous is not None:
            status = previous.status.model_copy(update={"online": False})
        stored = StoredStatus(status, at)
        self._latest[device_id] = stored
        return stored

    def forget(self, device_id: str) -> None:
        self._latest.pop(device_id, None)
