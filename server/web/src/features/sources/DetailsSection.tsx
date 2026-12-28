import { Code, SimpleGrid } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Field } from "../../components/Field";
import { Section } from "../../components/Section";
import { Timestamp } from "../../components/Timestamp";
import type { Source } from "./api";
import { typeLabel } from "./sourceText";

export function DetailsSection({ source }: { source: Source }) {
  const { t } = useTranslation("sources");
  return (
    <Section title={t("details.title")} order={3}>
      <SimpleGrid cols={{ base: 1, xs: 2 }}>
        <Field label={t("details.type")}>{typeLabel(t, source.type)}</Field>
        <Field label={t("details.url")}>
          <Code>{source.base_url}</Code>
        </Field>
        <Field label={t("details.entries")}>{source.entry_count}</Field>
        <Field label={t("details.added")}>
          <Timestamp value={source.created_at} />
        </Field>
        <Field label={t("details.updated")}>
          <Timestamp value={source.updated_at} />
        </Field>
      </SimpleGrid>
    </Section>
  );
}
