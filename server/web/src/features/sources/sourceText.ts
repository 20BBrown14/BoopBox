import type { TFunction } from "i18next";
import { resources } from "../../i18n/resources";

type Types = typeof resources.sources.types;
type KnownType = keyof Types;
type KnownSetting<T extends KnownType> = Extract<
  keyof Types[T]["settings"],
  string
>;

function isKnownType(type: string): type is KnownType {
  return type in resources.sources.types;
}

function isKnownSetting<T extends KnownType>(
  type: T,
  key: string,
): key is KnownSetting<T> {
  return key in resources.sources.types[type].settings;
}

/** The type itself when the server has a type this UI doesn't know yet. */
export function typeLabel(t: TFunction<"sources">, type: string): string {
  return isKnownType(type) ? t(`types.${type}.label`) : type;
}

export function typeDescription(
  t: TFunction<"sources">,
  type: string,
): string | undefined {
  return isKnownType(type) ? t(`types.${type}.description`) : undefined;
}

export function secretLabel(t: TFunction<"sources">, type: string): string {
  return isKnownType(type) ? t(`types.${type}.secret`) : t("form.secret");
}

export function secretHint(t: TFunction<"sources">, type: string): string {
  return isKnownType(type)
    ? t(`types.${type}.secretHint`)
    : t("form.secretHint");
}

export function settingLabel(
  t: TFunction<"sources">,
  type: string,
  key: string,
): string {
  if (isKnownType(type) && isKnownSetting(type, key)) {
    return t(`types.${type}.settings.${key}.label`);
  }
  return key;
}

export function settingHint(
  t: TFunction<"sources">,
  type: string,
  key: string,
): string | undefined {
  if (isKnownType(type) && isKnownSetting(type, key)) {
    return t(`types.${type}.settings.${key}.hint`);
  }
  return undefined;
}
