import type { TFunction } from "i18next";
import { resources } from "../../i18n/resources";

type Keys = typeof resources.serverSettings.keys;
/** `mqtt.host` and the like: the setting keys the translation file names. */
type KnownKey = {
  [Group in Extract<keyof Keys, string>]: Keys[Group] extends { label: string }
    ? Group
    : `${Group}.${Extract<keyof Keys[Group], string>}`;
}[Extract<keyof Keys, string>];

function isKnownKey(key: string): key is KnownKey {
  let node: unknown = resources.serverSettings.keys;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null || !(part in node)) {
      return false;
    }
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "object" && node !== null && "label" in node;
}

/** The key itself when the server has a setting this UI doesn't know yet. */
export function settingLabel(t: TFunction<"serverSettings">, key: string) {
  return isKnownKey(key) ? t(`keys.${key}.label`) : key;
}

export function settingHelp(
  t: TFunction<"serverSettings">,
  key: string,
): string | undefined {
  return isKnownKey(key) ? t(`keys.${key}.help`) : undefined;
}
