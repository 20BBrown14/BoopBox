import {
  Badge,
  Code,
  Group,
  Progress,
  SimpleGrid,
  Stack,
  Text,
} from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Field } from "../../components/Field";
import { Section } from "../../components/Section";
import { Timestamp } from "../../components/Timestamp";
import type { Device, DeviceStatus } from "./api";

export function OnlineBadge({ status }: { status: DeviceStatus }) {
  const { t } = useTranslation("devices");
  return status.online ? (
    <Badge color="green" variant="light">
      {t("status.online")}
    </Badge>
  ) : (
    <Badge color="gray" variant="light">
      {t("status.offline")}
    </Badge>
  );
}

/**
 * Every field stays in place so the grid doesn't shift. An offline box keeps
 * its last report, but not what it was playing.
 */
export function StatusSection({ device }: { device: Device }) {
  const { t } = useTranslation("devices");
  const { status } = device;
  const unknown = (
    <Text span={true} c="dimmed">
      {t("unknown")}
    </Text>
  );
  const noValue = (
    <Text span={true} c="dimmed">
      {t("status.noValue")}
    </Text>
  );
  let battery = noValue;
  let signal = noValue;
  if (status) {
    battery =
      status.battery === null ? (
        unknown
      ) : (
        <>{t("status.percent", { value: status.battery })}</>
      );
    signal =
      status.rssi === null ? (
        unknown
      ) : (
        <>{t("status.dbm", { value: status.rssi })}</>
      );
  }
  return (
    <Section title={t("status.title")} order={3}>
      <SimpleGrid cols={{ base: 1, xs: 2 }}>
        <Field label={t("status.connection")}>
          {status ? (
            <OnlineBadge status={status} />
          ) : (
            <Text span={true} c="dimmed">
              {t("status.none")}
            </Text>
          )}
        </Field>
        <Field label={t("details.lastSeen")}>
          <Timestamp value={device.last_seen_at} />
        </Field>
        <Field label={t("status.player")}>
          {status?.online && status.player ? (
            <Player status={status} />
          ) : (
            noValue
          )}
        </Field>
        <Field label={t("status.volume")}>
          {status && status.volume !== null ? (
            <Volume volume={status.volume} muted={status.muted === true} />
          ) : (
            noValue
          )}
        </Field>
        <Field label={t("status.battery")}>{battery}</Field>
        <Field label={t("status.signal")}>{signal}</Field>
      </SimpleGrid>
    </Section>
  );
}

function Player({ status }: { status: DeviceStatus }) {
  const { t } = useTranslation("devices");
  const player = status.player ?? "idle";
  const active = player !== "idle";
  return (
    <Stack gap={2}>
      <span>{t(`player.${player}`)}</span>
      {active && status.slug !== null && (
        <Group gap="xs">
          <Code>{status.slug}</Code>
          {status.pos !== null && (
            <Text span={true} size="sm" c="dimmed">
              {t("status.item", { n: status.pos + 1 })}
            </Text>
          )}
        </Group>
      )}
    </Stack>
  );
}

function Volume({ volume, muted }: { volume: number; muted: boolean }) {
  const { t } = useTranslation("devices");
  const percent = Math.round(volume * 100);
  return (
    <Group gap="sm" wrap="nowrap">
      <Progress
        aria-label={t("status.volume")}
        value={percent}
        flex={1}
        maw={160}
      />
      <Text span={true} size="sm">
        {t("status.percent", { value: percent })}
      </Text>
      {muted && (
        <Badge color="red" variant="light">
          {t("status.muted")}
        </Badge>
      )}
    </Group>
  );
}
