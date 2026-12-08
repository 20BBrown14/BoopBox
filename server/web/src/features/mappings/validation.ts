import type { TFunction } from "i18next";
import { cleanText } from "../users/validation";

export const MAPPING_NAME_MAX = 100;
export const SLUG_MAX = 128;
/** Leaves room for the server's "-" plus a 6-character suffix. */
const PROPOSAL_MAX = 121;
const FALLBACK_SLUG = "mapping";

const SLUG = /^[a-z0-9/_-]+$/;

/** As the server stores it: trimmed and lowercase. */
export function normalizeSlug(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * The slug the server makes from a name (app/mappings.py `propose_slug`),
 * before any suffix it adds when that one is taken. Empty for an empty name.
 */
export function proposeSlug(rawName: string): string {
  const name = cleanText(rawName);
  if (name === "") return "";
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, PROPOSAL_MAX)
    .replace(/-+$/, "");
  return slug || FALLBACK_SLUG;
}

export function nameProblem(
  t: TFunction<"mappings">,
  raw: string,
): string | null {
  const n = [...cleanText(raw)].length;
  return n >= 1 && n <= MAPPING_NAME_MAX
    ? null
    : t("form.nameLength", { max: MAPPING_NAME_MAX });
}

/** Blank is fine: the server then makes one from the name. */
export function slugProblem(
  t: TFunction<"mappings">,
  raw: string,
): string | null {
  const slug = normalizeSlug(raw);
  if (slug === "") return null;
  if (!SLUG.test(slug)) return t("form.slugCharacters");
  if (slug.length > SLUG_MAX) return t("form.slugLength", { max: SLUG_MAX });
  return null;
}
