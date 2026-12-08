import { Button, Group } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { confirmDanger } from "../../components/confirmDanger";
import { Section } from "../../components/Section";
import { type MappingDetail, useDeleteMapping } from "./api";

export function MappingDangerZone({
  mapping,
  onDeleted,
}: {
  mapping: MappingDetail;
  onDeleted: () => void;
}) {
  const { t } = useTranslation("mappings");
  const { t: tErrors } = useTranslation("errors");
  const remove = useDeleteMapping(mapping.id);

  const confirmDelete = async () => {
    const ok = await confirmDanger({
      title: t("danger.delete"),
      message: t("danger.confirmDelete"),
      target: t("danger.target", { name: mapping.name, slug: mapping.slug }),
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
