import { Code, SimpleGrid, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Field } from "../../components/Field";
import { Section } from "../../components/Section";
import { Timestamp } from "../../components/Timestamp";
import type { Device } from "./api";

/** Managers edit the name and MQTT account in their own section instead. */
export function DetailsSection({
  device,
  manage,
}: {
  device: Device;
  manage: boolean;
}) {
  const { t } = useTranslation("devices");
  const none = (
    <Text span={true} c="dimmed">
      {t("details.none")}
    </Text>
  );
  return (
    <Section title={t("details.title")} order={3}>
      <SimpleGrid cols={{ base: 1, xs: 2 }}>
        <Field label={t("detail.id")}>
          <Code>{device.id}</Code>
        </Field>
        {!manage && (
          <>
            <Field label={t("form.friendlyName")}>
              {device.friendly_name ?? none}
            </Field>
            <Field label={t("form.mqttAccount")}>
              {device.mqtt_account ?? none}
            </Field>
          </>
        )}
        <Field label={t("details.lastSeen")}>
          <Timestamp value={device.last_seen_at} />
        </Field>
        <Field label={t("details.firmware")}>
          {device.firmware_version ?? (
            <Text span={true} c="dimmed">
              {t("unknown")}
            </Text>
          )}
        </Field>
        <Field label={t("details.added")}>
          <Timestamp value={device.created_at} />
        </Field>
      </SimpleGrid>
    </Section>
  );
}
