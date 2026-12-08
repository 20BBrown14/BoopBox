"""Slug rules shared by the mapping routes and slug lookup on boops."""

import re
import secrets
import string
import unicodedata

SLUG_MAX = 128
SUFFIX_LENGTH = 6
# Room for "-" plus the suffix within SLUG_MAX.
PROPOSAL_MAX = SLUG_MAX - SUFFIX_LENGTH - 1
FALLBACK_SLUG = "mapping"

_SLUG_CHARS = re.compile(r"[a-z0-9/_-]+")
_SEPARATORS = re.compile(r"[^a-z0-9]+")
_SUFFIX_CHARS = string.ascii_lowercase + string.digits


def normalize_slug(raw: str) -> str:
    return raw.strip().lower()


def slug_problem(slug: str) -> str | None:
    if not 1 <= len(slug) <= SLUG_MAX:
        return f"must be 1 to {SLUG_MAX} characters"
    if not _SLUG_CHARS.fullmatch(slug):
        return "may only contain a-z, 0-9, /, _ and -"
    return None


def propose_slug(name: str) -> str:
    """A slug from a name: accents dropped, anything else outside a-z and 0-9
    turned into single dashes."""
    decomposed = unicodedata.normalize("NFKD", name.lower())
    letters = "".join(c for c in decomposed if not unicodedata.combining(c))
    slug = _SEPARATORS.sub("-", letters).strip("-")
    slug = slug[:PROPOSAL_MAX].rstrip("-")
    return slug or FALLBACK_SLUG


def with_suffix(slug: str) -> str:
    suffix = "".join(secrets.choice(_SUFFIX_CHARS) for _ in range(SUFFIX_LENGTH))
    return f"{slug}-{suffix}"
