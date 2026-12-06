import { TextInput } from "@mantine/core";
import type { GetInputPropsReturnType } from "@mantine/form";
import { useTranslation } from "react-i18next";
import type { SettingField } from "./api";
import { settingHint, settingLabel } from "./sourceText";

/** One text input per setting the source type declares. */
export function SettingsFields({
  type,
  fields,
  inputProps,
}: {
  type: string;
  fields: readonly SettingField[];
  inputProps: (key: string) => GetInputPropsReturnType;
}) {
  const { t } = useTranslation("sources");
  return fields.map((field) => (
    <TextInput
      key={field.key}
      label={settingLabel(t, type, field.key)}
      description={settingHint(t, type, field.key)}
      required={field.required}
      autoCapitalize="none"
      autoComplete="off"
      spellCheck={false}
      {...inputProps(field.key)}
    />
  ));
}

export function emptySettings(
  fields: readonly SettingField[],
  saved: Record<string, string> = {},
): Record<string, string> {
  return Object.fromEntries(
    fields.map((field) => [field.key, saved[field.key] ?? ""]),
  );
}
