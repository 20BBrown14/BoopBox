import { Badge, Group } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { Source } from "./api";

/** Nothing for an enabled source with a credential. */
export function SourceBadges({ source }: { source: Source }) {
  const { t } = useTranslation("sources");
  if (source.enabled && source.secret_set) return null;
  return (
    <Group gap="xs" wrap="nowrap" component="span">
      {!source.enabled && (
        <Badge color="gray" variant="light">
          {t("disabled")}
        </Badge>
      )}
      {!source.secret_set && (
        <Badge color="yellow" variant="light">
          {t("noCredential")}
        </Badge>
      )}
    </Group>
  );
}
