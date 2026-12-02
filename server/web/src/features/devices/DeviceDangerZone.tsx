import { Button, Group, Switch } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { confirmDanger } from "../../components/confirmDanger";
import { Section } from "../../components/Section";
import { type Device, useDeleteDevice, useUpdateDevice } from "./api";

export function DeviceDangerZone({
  device,
  onDeleted,
}: {
  device: Device;
  onDeleted: () => void;
}) {
  const { t } = useTranslation("devices");
  const { t: tErrors } = useTranslation("errors");
  const update = useUpdateDevice(device.id);
  const remove = useDeleteDevice(device.id);
  const name = device.friendly_name ?? device.id;
  const onError = (error: unknown) =>
    notifications.show({ color: "red", message: errorText(tErrors, error) });

  const setAllowed = async (allowed: boolean) => {
    if (!allowed) {
      const ok = await confirmDanger({
        title: t("danger.revoke"),
        message: t("danger.confirmRevoke"),
        target: name,
        confirmLabel: t("danger.revoke"),
      });
      if (!ok) return;
    }
    update.mutate({ revoked: !allowed }, { onError });
  };

  const confirmDelete = async () => {
    const ok = await confirmDanger({
      title: t("danger.delete"),
      message: t("danger.confirmDelete"),
      target: name,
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
        label={t("danger.allowed")}
        description={t("danger.allowedHint")}
        checked={!device.revoked}
        disabled={update.isPending}
        onChange={(event) => void setAllowed(event.currentTarget.checked)}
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
