import { Button, Group, Progress, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { Timestamp } from "../../components/Timestamp";
import { type Seed, type Source, useReseedSource } from "./api";

function SeedState({ seed }: { seed: Seed | null }) {
  const { t, i18n } = useTranslation("sources");
  const number = new Intl.NumberFormat(i18n.resolvedLanguage ?? i18n.language);

  if (seed === null) return <Text size="sm">{t("index.none")}</Text>;
  if (seed.state === "done") {
    return (
      <Text size="sm">
        {t("index.done")} <Timestamp value={seed.finished_at} />
      </Text>
    );
  }
  if (seed.state === "failed") {
    return (
      <Text size="sm" c="red">
        {seed.error === "source_unavailable"
          ? t("index.failedUnavailable")
          : t("index.failed")}
      </Text>
    );
  }

  const total = seed.items_total;
  return (
    <Stack gap={4}>
      <Text size="sm">
        {total === null
          ? t("index.starting")
          : t("index.running", {
              done: number.format(seed.items_done),
              total: number.format(total),
            })}
      </Text>
      <Progress
        aria-label={t("index.progress")}
        value={total ? (100 * seed.items_done) / total : 0}
        animated={true}
      />
      {seed.retry_at !== null && (
        <Text size="sm" c="dimmed">
          {t("index.waiting")} <Timestamp value={seed.retry_at} />
        </Text>
      )}
    </Stack>
  );
}

export function IndexStatus({ source }: { source: Source }) {
  const { t } = useTranslation("sources");
  const { t: tErrors } = useTranslation("errors");
  const reseed = useReseedSource(source.id);
  const running = source.seed?.state === "running";

  return (
    <Stack gap="xs" role="group" aria-label={t("index.title")}>
      <Text size="sm" fw={500}>
        {t("index.title")}
      </Text>
      <Text size="sm" c="dimmed">
        {t("index.hint")}
      </Text>
      <SeedState seed={source.seed} />
      <Group>
        <Button
          variant="default"
          loading={reseed.isPending}
          disabled={running || !source.enabled}
          onClick={() =>
            reseed.mutate(undefined, {
              onError: (error) =>
                notifications.show({
                  color: "red",
                  message: errorText(tErrors, error),
                }),
            })
          }
        >
          {t("index.reindex")}
        </Button>
      </Group>
    </Stack>
  );
}
