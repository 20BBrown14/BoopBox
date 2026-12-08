"""Device ids and the secrets a box presents over HTTP."""

import re
import secrets

DEVICE_ID_MAX = 32
# `boopbox/all/cmd` is the broadcast topic, so no box may be called this.
RESERVED_DEVICE_IDS = frozenset({"all"})

_DEVICE_ID_RE = re.compile(r"[a-z0-9_-]+")


def new_device_secret() -> str:
    return secrets.token_urlsafe(32)


def device_id_problem(value: str) -> str | None:
    """Checked as typed: an id with capitals is rejected, not lowercased."""
    if not 1 <= len(value) <= DEVICE_ID_MAX:
        return f"must be 1 to {DEVICE_ID_MAX} characters"
    if not _DEVICE_ID_RE.fullmatch(value):
        return "may only contain a-z, 0-9, '_' and '-'"
    if value in RESERVED_DEVICE_IDS:
        return f"'{value}' is reserved"
    return None
