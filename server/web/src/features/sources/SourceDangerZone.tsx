import { Button, Group } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { confirmDanger } from "../../components/confirmDanger";
import { Section } from "../../components/Section";
import { type Source, useDeleteSource } from "./api";

export function SourceDangerZone({
  source,
  onDeleted,
}: {
  source: Source;
  onDeleted: () => void;
}) {
  const { t } = useTranslation("sources");
  const { t: tErrors } = useTranslation("errors");
  const remove = useDeleteSource(source.id);

  const confirmDelete = async () => {
    const ok = await confirmDanger({
      title: t("danger.delete"),
      message: t("danger.confirmDelete", { count: source.entry_count }),
      target: source.name,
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
