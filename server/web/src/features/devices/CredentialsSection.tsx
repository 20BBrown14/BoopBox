import { Badge, Button, Group, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import type { UseMutationResult } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { confirmDanger } from "../../components/confirmDanger";
import { SecretReveal } from "../../components/SecretReveal";
import { Section } from "../../components/Section";
import {
  type Device,
  useRegenerateDeviceToken,
  useRegenerateOtaSecret,
} from "./api";
import { FirmwareHint } from "./FirmwareHint";

type Kind = "otaSecret" | "deviceToken";

function CredentialRow({
  device,
  kind,
  isSet,
  regenerate,
}: {
  device: Device;
  kind: Kind;
  isSet: boolean;
  /** Absent without `devices.manage`. */
  regenerate?: UseMutationResult<{ secret: string }, Error, void>;
}) {
  const { t } = useTranslation("devices");
  const { t: tErrors } = useTranslation("errors");
  const name = device.friendly_name ?? device.id;
  const action =
    kind === "otaSecret"
      ? t("credentials.regenerateOtaSecret")
      : t("credentials.regenerateDeviceToken");

  const start = async () => {
    if (!regenerate) return;
    const ok = await confirmDanger({
      title: action,
      message: t("credentials.confirmRegenerate"),
      target: name,
      confirmLabel: t("credentials.regenerate"),
    });
    if (!ok) return;
    regenerate.mutate(undefined, {
      onError: (error) =>
        notifications.show({
          color: "red",
          message: errorText(tErrors, error),
        }),
    });
  };

  const secret = regenerate?.data?.secret;
  return (
    <Group justify="space-between">
      <Group gap="xs">
        <Text>{t(`secrets.${kind}`)}</Text>
        <Badge color={isSet ? "green" : "gray"} variant="light">
          {isSet ? t("credentials.set") : t("credentials.notSet")}
        </Badge>
      </Group>
      {regenerate && (
        <>
          <Button
            variant="default"
            loading={regenerate.isPending}
            onClick={() => void start()}
            aria-label={action}
          >
            {t("credentials.regenerate")}
          </Button>
          <SecretReveal
            opened={secret !== undefined}
            title={
              kind === "otaSecret"
                ? t("credentials.revealOtaSecret", { name })
                : t("credentials.revealDeviceToken", { name })
            }
            secrets={
              secret === undefined
                ? []
                : [{ label: t(`secrets.${kind}`), value: secret }]
            }
            warning={
              secret !== undefined && (
                <FirmwareHint secrets={kind} id={device.id} />
              )
            }
            onDone={() => regenerate.reset()}
          />
        </>
      )}
    </Group>
  );
}

export function CredentialsSection({
  device,
  manage,
}: {
  device: Device;
  manage: boolean;
}) {
  const { t } = useTranslation("devices");
  const ota = useRegenerateOtaSecret(device.id);
  const token = useRegenerateDeviceToken(device.id);
  return (
    <Section title={t("credentials.title")} order={3}>
      <CredentialRow
        device={device}
        kind="otaSecret"
        isSet={device.ota_secret_set}
        regenerate={manage ? ota : undefined}
      />
      <CredentialRow
        device={device}
        kind="deviceToken"
        isSet={device.device_token_set}
        regenerate={manage ? token : undefined}
      />
    </Section>
  );
}
