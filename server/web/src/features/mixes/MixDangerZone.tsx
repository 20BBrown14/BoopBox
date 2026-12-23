import { Button, Group } from "@mantine/core";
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

  return (
    <Section title={t("danger.title")} order={3}>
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
