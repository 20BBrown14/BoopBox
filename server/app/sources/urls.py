"""Normalizing `media_sources.base_url`, so trivial variants of one server hit
the `(type, base_url)` unique index."""

from urllib.parse import urlsplit

from app.validation import clean, length_problem

BASE_URL_MAX = 2048

_DEFAULT_PORTS = {"http": 80, "https": 443}


class BaseUrlProblem(ValueError):
    """The message is a short phrase without the field name."""


def normalize_base_url(raw: str) -> str:
    """Lowercase scheme and host, no default port, no trailing slash. The path
    is kept, since a server can sit under one. Raises `BaseUrlProblem`."""
    value = clean(raw)
    if value == "":
        raise BaseUrlProblem("is required")
    if any(char.isspace() or not char.isprintable() for char in value):
        raise BaseUrlProblem("must not contain spaces or control characters")
    if "?" in value or "#" in value:
        raise BaseUrlProblem("must not have a query or fragment")
    try:
        parts = urlsplit(value)
    except ValueError:
        raise BaseUrlProblem("must be a valid URL") from None
    scheme = parts.scheme.lower()
    if scheme not in _DEFAULT_PORTS or not value[len(scheme) :].startswith("://"):
        raise BaseUrlProblem("must start with http:// or https://")
    if "@" in parts.netloc:
        raise BaseUrlProblem("must not contain a username or password")
    host = parts.hostname
    if not host:
        raise BaseUrlProblem("must include a host")
    try:
        port = parts.port
    except ValueError:
        raise BaseUrlProblem("has an invalid port") from None
    netloc = f"[{host}]" if ":" in host else host
    if port is not None and port != _DEFAULT_PORTS[scheme]:
        netloc = f"{netloc}:{port}"
    normalized = f"{scheme}://{netloc}{parts.path.rstrip('/')}"
    problem = length_problem(normalized, 1, BASE_URL_MAX)
    if problem is not None:
        raise BaseUrlProblem(problem)
    return normalized
