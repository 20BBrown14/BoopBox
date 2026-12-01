import type { TFunction } from "i18next";
import type { ServerSetting } from "./api";

/** What a field holds while editing. NumberInput gives "" when cleared. */
export type FieldValue = string | number | boolean;

export function initialValue(setting: ServerSetting): FieldValue {
  if (setting.secret) return "";
  const value = setting.value;
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  return setting.kind === "boolean" ? false : "";
}

/** The value as the server stores it. */
export function toServerValue(
  setting: ServerSetting,
  value: FieldValue,
): unknown {
  if (setting.kind === "string" && typeof value === "string") {
    return value.trim();
  }
  return value;
}

export function settingProblem(
  t: TFunction<"serverSettings">,
  setting: ServerSetting,
  value: FieldValue,
): string | null {
  if (setting.kind === "integer") {
    if (typeof value !== "number" || !Number.isInteger(value)) {
      return t("validation.wholeNumber");
    }
    if (setting.minimum !== null && value < setting.minimum) {
      return t("validation.minimum", { min: setting.minimum });
    }
    if (setting.maximum !== null && value > setting.maximum) {
      return t("validation.maximum", { max: setting.maximum });
    }
    return null;
  }
  if (setting.kind !== "string" && setting.kind !== "secret") return null;
  if (typeof value !== "string") return null;
  const text = setting.kind === "string" ? value.trim() : value;
  if (text.length < setting.min_length) {
    return setting.min_length === 1
      ? t("validation.required")
      : t("validation.minLength", { count: setting.min_length });
  }
  if (setting.max_length !== null && text.length > setting.max_length) {
    return t("validation.maxLength", { count: setting.max_length });
  }
  return null;
}

/** A non-secret value as text, for confirms and read-only display. */
export function formatValue(
  t: TFunction<"serverSettings">,
  value: unknown,
): string {
  if (value === true) return t("values.on");
  if (value === false) return t("values.off");
  if (value === "" || value === null || value === undefined) {
    return t("values.empty");
  }
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  return JSON.stringify(value);
}
