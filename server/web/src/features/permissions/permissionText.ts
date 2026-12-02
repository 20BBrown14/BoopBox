import type { TFunction } from "i18next";
import { resources } from "../../i18n/resources";

type Texts = typeof resources.permissions;
/** `users.manage` and the like: the ids the translation file names. */
type KnownId = {
  [
    Group in Exclude<keyof Texts, "section">
  ]: `${Group}.${Extract<keyof Texts[Group], string>}`;
}[Exclude<keyof Texts, "section">];

// The translation keys nest on the dot in the id, so `users.manage.label`
// resolves as i18next's key separator expects.
function isKnownId(id: string): id is KnownId {
  const [group, name, ...rest] = id.split(".");
  if (group === "section" || name === undefined || rest.length > 0)
    return false;
  const texts = (resources.permissions as Record<string, unknown>)[group];
  return typeof texts === "object" && texts !== null && name in texts;
}

/** The id itself when the catalog has a permission this UI doesn't know yet. */
export function permissionLabel(t: TFunction<"permissions">, id: string) {
  return isKnownId(id) ? t(`${id}.label`) : id;
}

export function permissionDescription(
  t: TFunction<"permissions">,
  id: string,
): string | undefined {
  return isKnownId(id) ? t(`${id}.description`) : undefined;
}
