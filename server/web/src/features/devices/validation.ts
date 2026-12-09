import type { TFunction } from "i18next";
import { cleanText } from "../users/validation";

export const DEVICE_ID_MAX = 32;
export const DEVICE_TEXT_MAX = 64;

const DEVICE_ID = /^[a-z0-9_-]+$/;

export function deviceIdProblem(
  t: TFunction<"devices">,
  raw: string,
): string | null {
  const value = cleanText(raw);
  if (value === "") return t("form.idRequired");
  if (!DEVICE_ID.test(value)) return t("form.idCharacters");
  if ([...value].length > DEVICE_ID_MAX) {
    return t("form.idLength", { max: DEVICE_ID_MAX });
  }
  return null;
}

/** Empty is allowed and means none. */
export function deviceTextProblem(
  t: TFunction<"devices">,
  raw: string,
): string | null {
  return [...cleanText(raw)].length > DEVICE_TEXT_MAX
    ? t("form.textLength", { max: DEVICE_TEXT_MAX })
    : null;
}
