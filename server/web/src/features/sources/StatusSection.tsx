import { Stack, Switch } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { confirmDanger } from "../../components/confirmDanger";
import { Section } from "../../components/Section";
import { type Source, useUpdateSource } from "./api";
import { IndexStatus } from "./IndexStatus";

export function StatusSection({ source }: { source: Source }) {
  const { t } = useTranslation("sources");
  const { t: tErrors } = useTranslation("errors");
  const update = useUpdateSource(source.id);

  const setEnabled = async (enabled: boolean) => {
    if (!enabled) {
      const ok = await confirmDanger({
        title: t("status.disable"),
        message: t("status.confirmDisable", { count: source.entry_count }),
        target: source.name,
        confirmLabel: t("status.disable"),
      });
      if (!ok) return;
    }
    update.mutate(
      { enabled },
      {
        onError: (error) =>
          notifications.show({
            color: "red",
            message: errorText(tErrors, error),
          }),
      },
    );
  };

  return (
    <Section title={t("status.title")} order={3}>
      <Stack gap="lg">
        <Switch
          label={t("status.enabled")}
          description={t("status.enabledHint")}
          checked={source.enabled}
          disabled={update.isPending}
          onChange={(event) => void setEnabled(event.currentTarget.checked)}
        />
        <IndexStatus source={source} />
      </Stack>
    </Section>
  );
}
