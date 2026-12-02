import { Button, Divider, Group, Stack } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { globalReaction } from "../../api/queryClient";
import { Section } from "../../components/Section";
import {
  type ServerSetting,
  type SettingChange,
  useSaveServerSettings,
} from "./api";
import { confirmChange } from "./confirmChange";
import { keepsData, shortens } from "./groups";
import { SettingRow } from "./SettingRow";
import { settingLabel } from "./settingText";
import {
  type FieldValue,
  formatValue,
  initialValue,
  settingProblem,
  toServerValue,
} from "./values";

function without<T>(record: Record<string, T>, key: string) {
  const { [key]: _, ...rest } = record;
  return rest;
}

function withoutKey(set: ReadonlySet<string>, key: string) {
  const next = new Set(set);
  next.delete(key);
  return next;
}

/**
 * A group of settings saved together. Unedited fields always show the
 * server's value; edits are kept until they are saved.
 */
export function SettingsSection({
  title,
  settings,
  onApplied,
}: {
  title: string;
  settings: ServerSetting[];
  /** The settings a save changed. */
  onApplied: (settings: ServerSetting[]) => void;
}) {
  const { t } = useTranslation("serverSettings");
  const { t: tErrors } = useTranslation("errors");
  const save = useSaveServerSettings();
  const [edits, setEdits] = useState<Record<string, FieldValue>>({});
  const [replacing, setReplacing] = useState<ReadonlySet<string>>(new Set());
  const [resets, setResets] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});

  const resetPending = (setting: ServerSetting) =>
    resets.has(setting.key) && !setting.is_default;

  const shown = (setting: ServerSetting): FieldValue => {
    if (resetPending(setting)) {
      return initialValue({ ...setting, value: setting.default });
    }
    return edits[setting.key] ?? initialValue(setting);
  };

  const changes: SettingChange[] = settings.flatMap(
    (setting): SettingChange[] => {
      const { key } = setting;
      if (!setting.editable) return [];
      if (resetPending(setting)) return [{ key, reset: true }];
      if (setting.secret) {
        return replacing.has(key)
          ? [{ key, reset: false, value: edits[key] ?? "" }]
          : [];
      }
      if (!(key in edits)) return [];
      const value = toServerValue(setting, edits[key]);
      return value === setting.value ? [] : [{ key, reset: false, value }];
    },
  );

  const edit = (key: string, value: FieldValue) => {
    setEdits((current) => ({ ...current, [key]: value }));
    setResets((current) => withoutKey(current, key));
    setErrors((current) => without(current, key));
  };

  const forget = (key: string) => {
    setEdits((current) => without(current, key));
    setReplacing((current) => withoutKey(current, key));
    setResets((current) => withoutKey(current, key));
    setErrors((current) => without(current, key));
  };

  const byKey = (key: string) => settings.find((s) => s.key === key)!;

  const confirmMessages = () => {
    const messages: string[] = [];
    let retentionLoss = false;
    for (const change of changes) {
      const setting = byKey(change.key);
      const label = settingLabel(t, setting.key);
      const target = change.reset ? setting.default : change.value;
      if (change.reset) {
        messages.push(
          setting.secret
            ? t("confirm.resetMessage", { label })
            : t("confirm.resetMessageWithValue", {
                label,
                value: formatValue(t, setting.default),
              }),
        );
      }
      if (keepsData(setting.key) && shortens(setting.value, target)) {
        if (setting.key === "backup.keep_count") {
          messages.push(t("confirm.backupLoss", { count: Number(target) }));
        } else {
          retentionLoss = true;
        }
      }
    }
    if (retentionLoss) messages.push(t("confirm.retentionLoss"));
    return messages;
  };

  const submit = async () => {
    if (changes.length === 0) return;
    const problems: Record<string, string> = {};
    for (const change of changes) {
      if (change.reset) continue;
      const setting = byKey(change.key);
      const problem = settingProblem(t, setting, edits[change.key] ?? "");
      if (problem) problems[change.key] = problem;
    }
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;

    const messages = confirmMessages();
    if (messages.length > 0) {
      const lossy = changes.some((change) => {
        const setting = byKey(change.key);
        const target = change.reset ? setting.default : change.value;
        return keepsData(setting.key) && shortens(setting.value, target);
      });
      const confirmed = await confirmChange({
        title: t("confirm.saveTitle"),
        messages,
        confirmLabel: t("section.save"),
        danger: lossy,
      });
      if (!confirmed) return;
    }

    let result;
    try {
      result = await save.mutateAsync(changes);
    } catch (error) {
      if (globalReaction(error) === null) {
        notifications.show({
          color: "red",
          message: errorText(tErrors, error),
        });
      }
      return;
    }
    result.saved.forEach(forget);
    setErrors(
      Object.fromEntries(
        result.rejected.map(({ key, error }) => [
          key,
          errorText(tErrors, error),
        ]),
      ),
    );
    if (result.rejected.length === 0) {
      notifications.show({ color: "green", message: t("section.saved") });
    } else if (result.saved.length > 0) {
      notifications.show({ color: "yellow", message: t("section.partial") });
    }
    onApplied(result.saved.map(byKey));
  };

  return (
    <Section title={title}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        noValidate={true}
      >
        <Stack>
          {settings.map((setting, index) => (
            <Fragment key={setting.key}>
              {index > 0 && <Divider />}
              <SettingRow
                setting={setting}
                value={shown(setting)}
                error={errors[setting.key]}
                replacing={replacing.has(setting.key)}
                resetPending={resetPending(setting)}
                onChange={(value) => edit(setting.key, value)}
                onReplace={() => {
                  setReplacing((current) => new Set(current).add(setting.key));
                  setResets((current) => withoutKey(current, setting.key));
                }}
                onCancelReplace={() => forget(setting.key)}
                onReset={() => {
                  forget(setting.key);
                  setResets((current) => new Set(current).add(setting.key));
                }}
                onUndoReset={() =>
                  setResets((current) => withoutKey(current, setting.key))
                }
              />
            </Fragment>
          ))}
          {settings.some((setting) => setting.editable) && (
            <Group justify="flex-end">
              <Button
                type="submit"
                disabled={changes.length === 0}
                loading={save.isPending}
              >
                {t("section.save")}
              </Button>
            </Group>
          )}
        </Stack>
      </form>
    </Section>
  );
}
