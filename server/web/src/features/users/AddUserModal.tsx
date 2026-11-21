import { Button, Group, Modal, Stack, TextInput } from "@mantine/core";
import { useForm } from "@mantine/form";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { applyApiError } from "../../api/formErrors";
import { useCreateUser } from "./api";
import {
  cleanText,
  DISPLAY_NAME_MAX,
  DISPLAY_NAME_MIN,
  displayNameOk,
  emailOk,
} from "./validation";

interface AddUserValues {
  display_name: string;
  email: string;
}

export function AddUserModal({
  opened,
  onClose,
}: {
  opened: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation("users");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const navigate = useNavigate();
  const create = useCreateUser();
  const form = useForm<AddUserValues>({
    mode: "uncontrolled",
    initialValues: { display_name: "", email: "" },
    validate: {
      display_name: (value) =>
        displayNameOk(cleanText(value))
          ? null
          : t("add.displayNameLength", {
              min: DISPLAY_NAME_MIN,
              max: DISPLAY_NAME_MAX,
            }),
      email: (value) =>
        emailOk(cleanText(value)) ? null : t("add.emailInvalid"),
    },
  });

  const close = () => {
    form.reset();
    create.reset();
    onClose();
  };

  const submit = (values: AddUserValues) => {
    const email = cleanText(values.email);
    create.mutate(
      { display_name: cleanText(values.display_name), email: email || null },
      {
        onSuccess: (user) => void navigate(`/users/${user.id}`),
        onError: (error) => applyApiError(form, error, tErrors),
      },
    );
  };

  return (
    <Modal opened={opened} onClose={close} title={t("add.title")}>
      <form onSubmit={form.onSubmit(submit)} noValidate={true}>
        <Stack>
          <TextInput
            label={t("add.displayName")}
            required={true}
            data-autofocus={true}
            key={form.key("display_name")}
            {...form.getInputProps("display_name")}
          />
          <TextInput
            label={t("add.email")}
            description={t("add.emailHint")}
            type="email"
            autoComplete="off"
            key={form.key("email")}
            {...form.getInputProps("email")}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              {tCommon("cancel")}
            </Button>
            <Button type="submit" loading={create.isPending}>
              {t("add.submit")}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
