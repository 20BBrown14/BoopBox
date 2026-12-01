import {
  Button,
  Grid,
  Group,
  NumberInput,
  PasswordInput,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { type ChangeEvent, type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import type { ServerSetting } from "./api";
import { settingHelp, settingLabel } from "./settingText";
import type { FieldValue } from "./values";

const TEXTAREA_ABOVE = 1024;

export interface SettingFieldProps {
  setting: ServerSetting;
  value: FieldValue;
  onChange: (value: FieldValue) => void;
  error?: ReactNode;
  readOnly?: boolean;
  /** Secrets only: whether a new value is being entered. */
  replacing?: boolean;
  onReplace?: () => void;
  onCancelReplace?: () => void;
  /** Under the help text: markers and notes. */
  aside?: ReactNode;
  /** Under the control: the row's buttons. */
  actions?: ReactNode;
}

/**
 * One setting: label, help and `aside` on the left, the control chosen by
 * `kind` and `actions` on the right. The columns stack on narrow screens.
 */
export function SettingField({
  setting,
  value,
  onChange,
  error,
  readOnly = false,
  replacing = false,
  onReplace,
  onCancelReplace,
  aside,
  actions,
}: SettingFieldProps) {
  const { t } = useTranslation("serverSettings");
  const inputId = useId();
  const labelId = useId();
  const helpId = useId();
  const label = settingLabel(t, setting.key);
  const help = settingHelp(t, setting.key);
  const text = typeof value === "string" ? value : "";
  const hasInput = !setting.secret || replacing;
  const common = {
    id: inputId,
    // Mantine only links its own description, so a hidden copy keeps the
    // input described by the help shown in the left column.
    description: help,
    descriptionProps: { style: { display: "none" } },
    error,
    readOnly,
  };

  let control: ReactNode;
  switch (setting.kind) {
    case "integer":
      control = (
        <NumberInput
          {...common}
          value={typeof value === "boolean" ? "" : value}
          onChange={onChange}
          min={setting.minimum ?? undefined}
          max={setting.maximum ?? undefined}
          allowDecimal={false}
          clampBehavior="none"
          maw={240}
        />
      );
      break;
    case "boolean":
      control = (
        <Switch
          id={inputId}
          aria-describedby={help === undefined ? undefined : helpId}
          error={error}
          checked={value === true}
          disabled={readOnly}
          onChange={(event) => onChange(event.currentTarget.checked)}
        />
      );
      break;
    case "enum":
      control = (
        <Select
          {...common}
          data={setting.choices}
          value={text}
          allowDeselect={false}
          onChange={(choice) => {
            if (choice !== null) onChange(choice);
          }}
        />
      );
      break;
    case "secret":
      control = replacing ? (
        <Group align="flex-start" wrap="nowrap">
          <PasswordInput
            {...common}
            value={text}
            onChange={(event) => onChange(event.currentTarget.value)}
            autoComplete="new-password"
            style={{ flex: 1 }}
          />
          <Button variant="default" onClick={onCancelReplace}>
            {t("row.cancel")}
          </Button>
        </Group>
      ) : (
        <Group role="group" aria-labelledby={labelId}>
          <Text>{setting.is_set ? t("values.set") : t("values.notSet")}</Text>
          {!readOnly && (
            <Button variant="default" size="xs" onClick={onReplace}>
              {t("row.replace")}
            </Button>
          )}
        </Group>
      );
      break;
    default: {
      const inputProps = {
        ...common,
        value: text,
        onChange: (
          event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
        ) => onChange(event.currentTarget.value),
        autoComplete: "off",
        spellCheck: false,
      };
      control =
        (setting.max_length ?? 0) > TEXTAREA_ABOVE ? (
          <Textarea {...inputProps} rows={6} resize="vertical" ff="monospace" />
        ) : (
          <TextInput {...inputProps} autoCapitalize="none" />
        );
    }
  }

  return (
    <Grid gap="sm">
      <Grid.Col span={{ base: 12, md: 5 }}>
        <Stack gap={4}>
          {hasInput ? (
            <Text component="label" htmlFor={inputId} fw={500} size="sm">
              {label}
            </Text>
          ) : (
            <Text id={labelId} fw={500} size="sm">
              {label}
            </Text>
          )}
          {help !== undefined && (
            <Text id={helpId} size="sm" c="dimmed">
              {help}
            </Text>
          )}
          {aside}
        </Stack>
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 7 }}>
        <Stack gap="xs">
          {control}
          {actions}
        </Stack>
      </Grid.Col>
    </Grid>
  );
}
