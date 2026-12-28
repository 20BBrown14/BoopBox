import { expect, test } from "vitest";
import { proposeSlug } from "../../../features/mixes/validation";

// The same cases as the server's tests/test_slugs.py, so the two stay in step.
test.each([
  ["Zelda", "zelda"],
  ["Zelda: Ocarina / Songs!", "zelda-ocarina-songs"],
  ["  --Bedtime--  ", "bedtime"],
  ["snake_case/path", "snake-case-path"],
  ["Pokémon Café", "pokemon-cafe"],
  ["Straße", "stra-e"],
  ["ﬁre", "fire"],
  ["Track 10", "track-10"],
  ["日本の歌 Mix", "mix"],
  ["🎵🎶", "mix"],
  ["日本", "mix"],
  ["!!!", "mix"],
])("%s proposes %s", (name, slug) => {
  expect(proposeSlug(name)).toBe(slug);
});

test("an empty name proposes nothing", () => {
  expect(proposeSlug("")).toBe("");
  expect(proposeSlug("   ")).toBe("");
});

test("the proposal leaves room for a suffix", () => {
  expect(proposeSlug("a".repeat(200))).toBe("a".repeat(121));
});

test("cutting it short drops a trailing dash", () => {
  expect(proposeSlug(`${"a".repeat(120)} b`)).toBe("a".repeat(120));
});
