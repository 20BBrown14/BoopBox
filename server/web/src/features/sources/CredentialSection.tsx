import {
  Badge,
  Button,
  Group,
  Modal,
  PasswordInput,
  Stack,
  Text,
} from "@mantine/core";
import { useForm } from "@mantine/form";
import { useDisclosure } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { applyApiError } from "../../api/formErrors";
import { Section } from "../../components/Section";
import { type Source, useReplaceSourceSecret } from "./api";
import { secretHint, secretLabel } from "./sourceText";
import { secretProblem } from "./validation";

export function CredentialSection({ source }: { source: Source }) {
  const { t } = useTranslation("sources");
  const [replacing, { open, close }] = useDisclosure(false);
  return (
    <Section title={t("credential.title")} order={3}>
      <Group justify="space-between">
        <Group gap="xs">
          <Text>{secretLabel(t, source.type)}</Text>
          <Badge color={source.secret_set ? "green" : "yellow"} variant="light">
            {source.secret_set ? t("credential.set") : t("credential.notSet")}
          </Badge>
        </Group>
        <Button variant="default" onClick={open}>
          {t("credential.replace")}
        </Button>
      </Group>
      <Modal
        opened={replacing}
        onClose={close}
        title={t("credential.replaceTitle", { name: source.name })}
      >
        {/* Unmounted on close, which drops what was typed. */}
        <ReplaceForm source={source} onDone={close} />
      </Modal>
    </Section>
  );
}

function ReplaceForm({
  source,
  onDone,
}: {
  source: Source;
  onDone: () => void;
}) {
  const { t } = useTranslation("sources");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const replace = useReplaceSourceSecret(source.id);
  const form = useForm({
    mode: "controlled",
    initialValues: { secret: "" },
    validate: { secret: (value) => secretProblem(t, value, true) },
  });

  const submit = ({ secret }: { secret: string }) =>
    replace.mutate(secret.trim(), {
      onSuccess: () => {
        replace.reset();
        notifications.show({
          color: "green",
          message: t("credential.replaced"),
        });
        onDone();
      },
      onError: (error) => applyApiError(form, error, tErrors),
    });

  return (
    <form onSubmit={form.onSubmit(submit)} noValidate={true}>
      <Stack>
        <Text size="sm">{t("credential.replaceHint")}</Text>
        <PasswordInput
          label={secretLabel(t, source.type)}
          description={secretHint(t, source.type)}
          required={true}
          autoComplete="new-password"
          data-autofocus={true}
          {...form.getInputProps("secret")}
        />
        <Group justify="flex-end">
          <Button
            variant="default"
            onClick={() => {
              replace.reset();
              onDone();
            }}
          >
            {tCommon("cancel")}
          </Button>
          <Button type="submit" loading={replace.isPending}>
            {t("credential.save")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
