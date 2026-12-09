import { Button, Group, TextInput } from "@mantine/core";
import { useForm } from "@mantine/form";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { applyApiError } from "../../api/formErrors";
import { Section } from "../../components/Section";
import { type UserDetail, type UserUpdate, useUpdateUser } from "./api";
import { cleanText, profileRules } from "./validation";

interface ProfileValues {
  display_name: string;
  email: string;
}

/** The fields whose cleaned value differs from the server's. */
function changedFields(values: ProfileValues, user: UserDetail): UserUpdate {
  const changes: UserUpdate = {};
  const displayName = cleanText(values.display_name);
  if (displayName !== user.display_name) changes.display_name = displayName;
  const email = cleanText(values.email) || null;
  if (email !== user.email) changes.email = email;
  return changes;
}

/**
 * Starts from the user it's given. The parent keys it by the server's values,
 * so a change from the server, a save included, starts a fresh form.
 */
export function ProfileSection({ user }: { user: UserDetail }) {
  const { t } = useTranslation("users");
  const { t: tErrors } = useTranslation("errors");
  const update = useUpdateUser(user.id);
  const form = useForm<ProfileValues>({
    mode: "controlled",
    initialValues: { display_name: user.display_name, email: user.email ?? "" },
    validate: profileRules(t),
  });
  const changes = changedFields(form.values, user);
  const unchanged = Object.keys(changes).length === 0;

  // mutateAsync rather than mutate's callbacks: a successful save remounts
  // this form, and mutate's callbacks don't run once it has unmounted.
  const save = () => {
    if (unchanged) return;
    void update.mutateAsync(changes).then(
      () => notifications.show({ color: "green", message: t("profile.saved") }),
      (error: unknown) => applyApiError(form, error, tErrors),
    );
  };

  return (
    <Section title={t("profile.title")} order={3}>
      <form onSubmit={form.onSubmit(save)} noValidate={true}>
        <Group align="flex-start">
          <TextInput
            label={t("form.displayName")}
            required={true}
            {...form.getInputProps("display_name")}
          />
          <TextInput
            label={t("form.email")}
            type="email"
            autoComplete="off"
            {...form.getInputProps("email")}
          />
        </Group>
        <Group mt="md">
          <Button type="submit" disabled={unchanged} loading={update.isPending}>
            {t("profile.save")}
          </Button>
        </Group>
      </form>
    </Section>
  );
}
