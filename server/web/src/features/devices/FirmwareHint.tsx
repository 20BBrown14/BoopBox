import { Code, Text } from "@mantine/core";
import { Trans, useTranslation } from "react-i18next";

/** Where revealed secrets go in the firmware's `secrets.yaml`. */
export function FirmwareHint({
  secrets,
  id,
}: {
  secrets: "both" | "otaSecret" | "deviceToken";
  id: string;
}) {
  const { t } = useTranslation("devices");
  return (
    <Text size="sm">
      <Trans
        t={t}
        i18nKey={`firmwareHint.${secrets}`}
        values={{ id }}
        components={{ code: <Code /> }}
      />
    </Text>
  );
}
