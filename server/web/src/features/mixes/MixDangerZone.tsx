import { Button, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { confirmDanger } from "../../components/confirmDanger";
import { Section } from "../../components/Section";
import { type MixDetail, useDeleteMix } from "./api";

export function MixDangerZone({
  mix,
  onDeleted,
}: {
  mix: MixDetail;
  onDeleted: () => void;
}) {
  const { t } = useTranslation("mixes");
  const { t: tErrors } = useTranslation("errors");
  const remove = useDeleteMix(mix.id);

  const confirmDelete = async () => {
    const ok = await confirmDanger({
      title: t("danger.delete"),
      message: t("danger.confirmDelete"),
      target: t("danger.target", { name: mix.name, slug: mix.slug }),
      confirmLabel: t("danger.delete"),
    });
    if (!ok) return;
    remove.mutate(undefined, {
      onSuccess: () => {
        notifications.show({ color: "green", message: t("danger.deleted") });
        onDeleted();
      },
      onError: (error) =>
        notifications.show({
          color: "red",
          message: errorText(tErrors, error),
        }),
    });
  };

  const blocked = !mix.all_devices && mix.hidden_device_count > 0;

  return (
    <Section title={t("danger.title")} order={3}>
      <Stack gap="xs" align="flex-start">
        <Button
          color="red"
          loading={remove.isPending}
          disabled={blocked}
          onClick={() => void confirmDelete()}
        >
          {t("danger.delete")}
        </Button>
        {blocked && (
          <Text size="sm" c="dimmed">
            {t("danger.hiddenBoxes")}
          </Text>
        )}
      </Stack>
    </Section>
  );
}
