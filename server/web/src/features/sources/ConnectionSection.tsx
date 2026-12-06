import { Alert, Button, Group, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { Section } from "../../components/Section";
import { type Source, useCheckSource } from "./api";

export function ConnectionSection({ source }: { source: Source }) {
  const { t } = useTranslation("sources");
  const { t: tErrors } = useTranslation("errors");
  const check = useCheckSource(source.id);

  let result = null;
  if (check.data?.ok) {
    result = (
      <Alert color="green" role="status">
        {t("connection.ok")}
      </Alert>
    );
  } else if (check.data) {
    result = (
      <Alert color="red" role="status">
        {check.data.code === "source_unavailable"
          ? t("connection.unavailable")
          : tErrors("unknown")}
      </Alert>
    );
  } else if (check.isError) {
    result = (
      <Alert color="red" role="status">
        {errorText(tErrors, check.error)}
      </Alert>
    );
  }

  return (
    <Section title={t("connection.title")} order={3}>
      <Text size="sm" c="dimmed">
        {t("connection.hint")}
      </Text>
      <Group>
        <Button
          variant="default"
          loading={check.isPending}
          onClick={() => check.mutate()}
        >
          {t("connection.check")}
        </Button>
      </Group>
      {!check.isPending && result}
    </Section>
  );
}
