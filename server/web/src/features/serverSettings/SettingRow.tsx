import { Badge, Button, Code, Group, Text } from "@mantine/core";
import { IconLock } from "@tabler/icons-react";
import { Trans, useTranslation } from "react-i18next";
import type { ServerSetting } from "./api";
import { SettingField } from "./SettingField";
import type { FieldValue } from "./values";

/** One setting in a section. The section holds the edits and saves them. */
export function SettingRow({
  setting,
  value,
  error,
  replacing,
  resetPending,
  onChange,
  onReplace,
  onCancelReplace,
  onReset,
  onUndoReset,
}: {
  setting: ServerSetting;
  value: FieldValue;
  error?: string;
  replacing: boolean;
  resetPending: boolean;
  onChange: (value: FieldValue) => void;
  onReplace: () => void;
  onCancelReplace: () => void;
  onReset: () => void;
  onUndoReset: () => void;
}) {
  const { t } = useTranslation("serverSettings");
  const generated = !setting.editable && !setting.overridden_by_env;
  const changed =
    !setting.is_default && !setting.overridden_by_env && !generated;

  const aside = (
    <>
      {resetPending ? (
        <Group>
          <Badge variant="light" color="orange">
            {t("row.resetPending")}
          </Badge>
        </Group>
      ) : (
        changed && (
          <Group>
            <Badge variant="light">{t("row.changed")}</Badge>
          </Group>
        )
      )}
      {setting.overridden_by_env && (
        <Group gap="xs" wrap="nowrap" align="flex-start">
          <IconLock size={16} aria-hidden={true} style={{ flexShrink: 0 }} />
          <Text size="sm">
            <Trans
              t={t}
              i18nKey="row.envOverride"
              values={{ name: setting.env_name }}
              components={{ code: <Code /> }}
            />
          </Text>
        </Group>
      )}
      {generated && (
        <Text size="sm" c="dimmed">
          {t("row.generated")}
        </Text>
      )}
    </>
  );

  const actions =
    setting.editable &&
    (resetPending ? (
      <Group>
        <Button variant="default" size="xs" onClick={onUndoReset}>
          {t("row.undoReset")}
        </Button>
      </Group>
    ) : (
      !setting.is_default && (
        <Group>
          <Button variant="default" size="xs" onClick={onReset}>
            {t("row.reset")}
          </Button>
        </Group>
      )
    ));

  return (
    <SettingField
      setting={resetPending ? { ...setting, is_set: false } : setting}
      value={value}
      onChange={onChange}
      error={error}
      readOnly={!setting.editable}
      replacing={replacing}
      onReplace={onReplace}
      onCancelReplace={onCancelReplace}
      aside={aside}
      actions={actions}
    />
  );
}
