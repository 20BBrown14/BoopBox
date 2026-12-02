import { Button, Group, Switch, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { confirmDanger } from "../../components/confirmDanger";
import { Section } from "../../components/Section";
import { useMe } from "../auth/api";
import { type UserDetail, useDeleteUser, useUpdateUser } from "./api";

/** Mirrors the server: the owner and yourself can't be disabled or deleted. */
export function DangerZoneSection({
  user,
  onDeleted,
}: {
  user: UserDetail;
  onDeleted: () => void;
}) {
  const { t } = useTranslation("users");
  const { t: tErrors } = useTranslation("errors");
  const self = useMe().data?.id === user.id;
  const update = useUpdateUser(user.id);
  const remove = useDeleteUser(user.id);
  const onError = (error: unknown) =>
    notifications.show({ color: "red", message: errorText(tErrors, error) });

  if (user.is_owner || self) {
    return (
      <Section title={t("danger.title")} order={3}>
        <Text size="sm" c="dimmed">
          {user.is_owner ? t("danger.ownerNote") : t("danger.selfNote")}
        </Text>
      </Section>
    );
  }

  const setEnabled = async (enabled: boolean) => {
    if (!enabled) {
      const ok = await confirmDanger({
        title: t("danger.disable"),
        message: t("danger.confirmDisable"),
        target: user.display_name,
        confirmLabel: t("danger.disable"),
      });
      if (!ok) return;
    }
    update.mutate({ disabled: !enabled }, { onError });
  };

  const confirmDelete = async () => {
    const ok = await confirmDanger({
      title: t("danger.delete"),
      message: t("danger.confirmDelete"),
      target: user.display_name,
      confirmLabel: t("danger.delete"),
    });
    if (!ok) return;
    remove.mutate(undefined, {
      onSuccess: () => {
        notifications.show({ color: "green", message: t("danger.deleted") });
        onDeleted();
      },
      onError,
    });
  };

  return (
    <Section title={t("danger.title")} order={3}>
      <Switch
        label={t("danger.enabled")}
        description={t("danger.enabledHint")}
        checked={user.status !== "disabled"}
        disabled={update.isPending}
        onChange={(event) => void setEnabled(event.currentTarget.checked)}
      />
      <Group>
        <Button
          color="red"
          loading={remove.isPending}
          onClick={() => void confirmDelete()}
        >
          {t("danger.delete")}
        </Button>
      </Group>
    </Section>
  );
}
