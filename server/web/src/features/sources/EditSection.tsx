import { Button, Group, PasswordInput, Stack, TextInput } from "@mantine/core";
import { useForm } from "@mantine/form";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/ApiError";
import { applyApiError } from "../../api/formErrors";
import { Section } from "../../components/Section";
import { cleanText } from "../users/validation";
import {
  type SettingField,
  type Source,
  type SourceUpdate,
  useUpdateSource,
} from "./api";
import { emptySettings, SettingsFields } from "./SettingsFields";
import { secretLabel } from "./sourceText";
import {
  cleanSettings,
  nameProblem,
  sameUrl,
  secretProblem,
  settingProblem,
  urlProblem,
} from "./validation";

interface EditValues {
  name: string;
  base_url: string;
  secret: string;
  settings: Record<string, string>;
}

function sameSettings(a: Record<string, string>, b: Record<string, string>) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => a[key] === b[key]);
}

/** The fields whose cleaned value differs from the server's. */
function changedFields(
  values: EditValues,
  source: Source,
  fields: readonly SettingField[],
): SourceUpdate {
  const changes: SourceUpdate = {};
  const name = cleanText(values.name);
  if (name !== source.name) changes.name = name;
  if (!sameUrl(values.base_url, source.base_url)) {
    changes.base_url = cleanText(values.base_url);
    changes.secret = values.secret.trim();
  }
  if (fields.length > 0) {
    const settings = cleanSettings(values.settings);
    if (!sameSettings(settings, source.settings)) changes.settings = settings;
  }
  return changes;
}

/**
 * Starts from the source it's given. The parent keys it by the server's
 * values, so a change from the server, a save included, starts a fresh form,
 * which also drops a typed credential.
 */
export function EditSection({
  source,
  fields,
}: {
  source: Source;
  /** The type's settings; empty when the type isn't one the UI can add. */
  fields: readonly SettingField[];
}) {
  const { t } = useTranslation("sources");
  const { t: tErrors } = useTranslation("errors");
  const update = useUpdateSource(source.id);
  const form = useForm<EditValues>({
    mode: "controlled",
    initialValues: {
      name: source.name,
      base_url: source.base_url,
      secret: "",
      settings: emptySettings(fields, source.settings),
    },
    validate: (values) => {
      const errors: Record<string, string | null> = {
        name: nameProblem(t, values.name),
        base_url: urlProblem(t, values.base_url),
        secret: sameUrl(values.base_url, source.base_url)
          ? null
          : secretProblem(t, values.secret, true),
      };
      for (const field of fields) {
        errors[`settings.${field.key}`] = settingProblem(
          t,
          values.settings[field.key] ?? "",
          field,
        );
      }
      return errors;
    },
  });
  const changes = changedFields(form.values, source, fields);
  const unchanged = Object.keys(changes).length === 0;

  // mutateAsync rather than mutate's callbacks: a successful save remounts
  // this form, and mutate's callbacks don't run once it has unmounted.
  const save = () => {
    if (unchanged) return;
    void update.mutateAsync(changes).then(
      () => notifications.show({ color: "green", message: t("edit.saved") }),
      (error: unknown) => {
        if (error instanceof ApiError && error.status === 409) {
          if (error.field === "name") {
            form.setFieldError("name", t("form.nameTaken"));
            return;
          }
          if (error.field === "base_url") {
            form.setFieldError("base_url", t("form.urlTaken"));
            return;
          }
        }
        if (
          error instanceof ApiError &&
          error.field === "secret" &&
          !("secret" in changes)
        ) {
          // The server read the URL as changed where `sameUrl` didn't, so
          // there's no credential field to show this under.
          notifications.show({
            color: "red",
            message: t("edit.newSecretHint"),
          });
          return;
        }
        applyApiError(form, error, tErrors);
      },
    );
  };

  return (
    <Section title={t("edit.title")} order={3}>
      <form onSubmit={form.onSubmit(save)} noValidate={true}>
        <Stack>
          <TextInput
            label={t("form.name")}
            description={t("form.nameHint")}
            required={true}
            autoComplete="off"
            {...form.getInputProps("name")}
          />
          <TextInput
            label={t("form.url")}
            description={t("form.urlHint")}
            required={true}
            type="url"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            {...form.getInputProps("base_url")}
          />
          {"secret" in changes && (
            <PasswordInput
              label={secretLabel(t, source.type)}
              description={t("edit.newSecretHint")}
              required={true}
              autoComplete="new-password"
              {...form.getInputProps("secret")}
            />
          )}
          <SettingsFields
            type={source.type}
            fields={fields}
            inputProps={(key) => form.getInputProps(`settings.${key}`)}
          />
        </Stack>
        <Group mt="md">
          <Button type="submit" disabled={unchanged} loading={update.isPending}>
            {t("edit.save")}
          </Button>
        </Group>
      </form>
    </Section>
  );
}
