import {
  Button,
  Center,
  Group,
  Loader,
  Modal,
  PasswordInput,
  Select,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { useForm } from "@mantine/form";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/ApiError";
import { errorText } from "../../api/errorText";
import { applyApiError } from "../../api/formErrors";
import { cleanText } from "../users/validation";
import { type SourceType, useCreateSource, useSourceTypes } from "./api";
import { emptySettings, SettingsFields } from "./SettingsFields";
import {
  secretHint,
  secretLabel,
  typeDescription,
  typeLabel,
} from "./sourceText";
import {
  cleanSettings,
  nameProblem,
  secretProblem,
  settingProblem,
  urlProblem,
} from "./validation";

interface AddSourceValues {
  type: string;
  name: string;
  base_url: string;
  secret: string;
  settings: Record<string, string>;
}

export function AddSourceModal({
  opened,
  onClose,
  onCreated,
}: {
  opened: boolean;
  onClose: () => void;
  onCreated: (id: number) => void;
}) {
  const { t } = useTranslation("sources");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const types = useSourceTypes();

  let body;
  if (types.data && types.data.length > 0) {
    // The form only lives while the modal is open, so closing it drops the
    // credential along with everything else typed.
    body = (
      <AddSourceForm
        types={types.data}
        onCancel={onClose}
        onCreated={(id) => {
          onClose();
          onCreated(id);
        }}
      />
    );
  } else if (types.isError) {
    body = (
      <Stack align="center">
        <Text>{errorText(tErrors, types.error)}</Text>
        <Button onClick={() => void types.refetch()}>{tCommon("retry")}</Button>
      </Stack>
    );
  } else {
    body = (
      <Center p="md">
        <Loader aria-label={tCommon("loading")} />
      </Center>
    );
  }

  return (
    <Modal opened={opened} onClose={onClose} title={t("add.title")}>
      {body}
    </Modal>
  );
}

function AddSourceForm({
  types,
  onCancel,
  onCreated,
}: {
  types: readonly SourceType[];
  onCancel: () => void;
  onCreated: (id: number) => void;
}) {
  const { t } = useTranslation("sources");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const create = useCreateSource();
  const typeOf = (name: string) =>
    types.find((type) => type.name === name) ?? types[0];
  const form = useForm<AddSourceValues>({
    mode: "controlled",
    initialValues: {
      type: types[0].name,
      name: "",
      base_url: "",
      secret: "",
      settings: emptySettings(types[0].settings),
    },
    validate: (values) => {
      const type = typeOf(values.type);
      const errors: Record<string, string | null> = {
        name: nameProblem(t, values.name),
        base_url: urlProblem(t, values.base_url),
        secret: secretProblem(t, values.secret, type.secret_required),
      };
      for (const field of type.settings) {
        errors[`settings.${field.key}`] = settingProblem(
          t,
          values.settings[field.key] ?? "",
          field,
        );
      }
      return errors;
    },
  });
  const type = typeOf(form.values.type);

  const cancel = () => {
    create.reset();
    onCancel();
  };

  const submit = (values: AddSourceValues) => {
    const secret = values.secret.trim();
    create.mutate(
      {
        type: type.name,
        name: cleanText(values.name),
        base_url: cleanText(values.base_url),
        settings: cleanSettings(values.settings),
        secret: secret === "" ? null : secret,
      },
      {
        onSuccess: (source) => {
          create.reset();
          onCreated(source.id);
        },
        onError: (error) => {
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
          applyApiError(form, error, tErrors);
        },
      },
    );
  };

  return (
    <form onSubmit={form.onSubmit(submit)} noValidate={true}>
      <Stack>
        <Select
          label={t("form.type")}
          description={t("form.typeHint")}
          data={types.map((option) => ({
            value: option.name,
            label: typeLabel(t, option.name),
          }))}
          value={type.name}
          allowDeselect={false}
          onChange={(value) => {
            if (value === null || value === type.name) return;
            form.setValues({
              type: value,
              settings: emptySettings(typeOf(value).settings),
            });
          }}
        />
        {typeDescription(t, type.name) && (
          <Text size="sm" c="dimmed">
            {typeDescription(t, type.name)}
          </Text>
        )}
        <TextInput
          label={t("form.name")}
          description={t("form.nameHint")}
          required={true}
          autoComplete="off"
          data-autofocus={true}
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
        <PasswordInput
          label={secretLabel(t, type.name)}
          description={secretHint(t, type.name)}
          required={type.secret_required}
          autoComplete="new-password"
          {...form.getInputProps("secret")}
        />
        <SettingsFields
          type={type.name}
          fields={type.settings}
          inputProps={(key) => form.getInputProps(`settings.${key}`)}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={cancel}>
            {tCommon("cancel")}
          </Button>
          <Button type="submit" loading={create.isPending}>
            {t("add.submit")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
