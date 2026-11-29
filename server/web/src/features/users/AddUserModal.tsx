import { Button, Group, Modal, Stack, TextInput } from "@mantine/core";
import { useForm } from "@mantine/form";
import { useTranslation } from "react-i18next";
import { applyApiError } from "../../api/formErrors";
import { useCreateUser } from "./api";
import { cleanText, profileRules } from "./validation";

interface AddUserValues {
  display_name: string;
  email: string;
}

export function AddUserModal({
  opened,
  onClose,
  onCreated,
}: {
  opened: boolean;
  onClose: () => void;
  onCreated: (id: number) => void;
}) {
  const { t } = useTranslation("users");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const create = useCreateUser();
  const form = useForm<AddUserValues>({
    mode: "uncontrolled",
    initialValues: { display_name: "", email: "" },
    validate: profileRules(t),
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
        onSuccess: (user) => {
          close();
          onCreated(user.id);
        },
        onError: (error) => applyApiError(form, error, tErrors),
      },
    );
  };

  return (
    <Modal opened={opened} onClose={close} title={t("add.title")}>
      <form onSubmit={form.onSubmit(submit)} noValidate={true}>
        <Stack>
          <TextInput
            label={t("form.displayName")}
            required={true}
            data-autofocus={true}
            key={form.key("display_name")}
            {...form.getInputProps("display_name")}
          />
          <TextInput
            label={t("form.email")}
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
