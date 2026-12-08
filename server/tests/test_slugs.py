"""app/mappings.py: slug checks and proposals."""

import re

import pytest

from app.mappings import (
    PROPOSAL_MAX,
    SLUG_MAX,
    normalize_slug,
    propose_slug,
    slug_problem,
    with_suffix,
)


def test_normalize_trims_and_lowercases():
    assert normalize_slug("  Boop/Zelda \n") == "boop/zelda"


@pytest.mark.parametrize("slug", ["a", "boop/zelda", "a_b-c/0", "x" * SLUG_MAX])
def test_valid_slugs(slug):
    assert slug_problem(slug) is None


@pytest.mark.parametrize(
    "slug, problem",
    [
        ("", "must be 1 to 128 characters"),
        ("x" * (SLUG_MAX + 1), "must be 1 to 128 characters"),
        ("Zelda", "may only contain a-z, 0-9, /, _ and -"),
        ("boop zelda", "may only contain a-z, 0-9, /, _ and -"),
        ("pokémon", "may only contain a-z, 0-9, /, _ and -"),
        ("a\nb", "may only contain a-z, 0-9, /, _ and -"),
    ],
)
def test_invalid_slugs(slug, problem):
    assert slug_problem(slug) == problem


@pytest.mark.parametrize(
    "name, slug",
    [
        ("Zelda", "zelda"),
        ("Zelda: Ocarina / Songs!", "zelda-ocarina-songs"),
        ("  --Bedtime--  ", "bedtime"),
        ("snake_case/path", "snake-case-path"),
        ("Pokémon Café", "pokemon-cafe"),
        ("Straße", "stra-e"),
        ("ﬁre", "fire"),
        ("Track 10", "track-10"),
        ("日本の歌 Mix", "mix"),
        ("🎵🎶", "mapping"),
        ("日本", "mapping"),
        ("!!!", "mapping"),
    ],
)
def test_proposals(name, slug):
    assert propose_slug(name) == slug


def test_proposal_is_cut_to_leave_room_for_a_suffix():
    assert propose_slug("a" * 200) == "a" * PROPOSAL_MAX


def test_proposal_cut_drops_a_trailing_dash():
    name = "a" * (PROPOSAL_MAX - 1) + " b"
    assert propose_slug(name) == "a" * (PROPOSAL_MAX - 1)


def test_proposals_are_valid_slugs_even_with_a_suffix():
    for name in ["x" * 300, "Zelda", "🎵", "a " * 100]:
        assert slug_problem(with_suffix(propose_slug(name))) is None


def test_suffix_shape():
    slug = with_suffix("zelda")
    assert re.fullmatch(r"zelda-[a-z0-9]{6}", slug)
    assert len({with_suffix("zelda") for _ in range(20)}) > 1
