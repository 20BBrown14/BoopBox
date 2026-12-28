import type { TFunction } from "i18next";
import { cleanText } from "../users/validation";
import type { SettingField } from "./api";

export const SOURCE_NAME_MAX = 64;
export const SECRET_MAX = 1024;

const length = (value: string) => [...value].length;

export function nameProblem(
  t: TFunction<"sources">,
  raw: string,
): string | null {
  const n = length(cleanText(raw));
  return n >= 1 && n <= SOURCE_NAME_MAX
    ? null
    : t("form.nameLength", { max: SOURCE_NAME_MAX });
}

/** The server checks the rest and says what's wrong. */
export function urlProblem(
  t: TFunction<"sources">,
  raw: string,
): string | null {
  return cleanText(raw) === "" ? t("form.urlRequired") : null;
}

export function secretProblem(
  t: TFunction<"sources">,
  raw: string,
  required: boolean,
): string | null {
  const value = raw.trim();
  if (value === "") return required ? t("form.secretRequired") : null;
  return length(value) > SECRET_MAX
    ? t("form.secretLength", { max: SECRET_MAX })
    : null;
}

export function settingProblem(
  t: TFunction<"sources">,
  raw: string,
  field: SettingField,
): string | null {
  const value = cleanText(raw);
  if (value === "") return field.required ? t("form.settingRequired") : null;
  return length(value) > field.max_length
    ? t("form.settingLength", { max: field.max_length })
    : null;
}

/** The cleaned settings, without blank values, as the server stores them. */
export function cleanSettings(
  values: Record<string, string>,
): Record<string, string> {
  const settings: Record<string, string> = {};
  for (const [key, raw] of Object.entries(values)) {
    const value = cleanText(raw);
    if (value !== "") settings[key] = value;
  }
  return settings;
}

/**
 * Close to the server's normalization, only to tell whether a URL really
 * changed. When this guesses wrong, the server's answer still decides.
 */
export function sameUrl(raw: string, saved: string): boolean {
  const value = cleanText(raw);
  try {
    const url = new URL(value);
    const path = url.pathname.replace(/\/+$/, "");
    return `${url.protocol}//${url.host}${path}` === saved;
  } catch {
    return value === saved;
  }
}
