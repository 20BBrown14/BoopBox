import { Badge, Group } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { Mix } from "./api";

/** Nothing for a mix that has entries and no problems. */
export function HealthBadges({ mix }: { mix: Mix }) {
  const { t } = useTranslation("mixes");
  if (mix.entry_count === 0) {
    return (
      <Badge color="gray" variant="light">
        {t("health.empty")}
      </Badge>
    );
  }
  if (mix.missing_count === 0 && mix.unusable_count === 0) return null;
  return (
    <Group gap="xs" component="span">
      {mix.missing_count > 0 && (
        <Badge color="red" variant="light">
          {t("health.missing", { count: mix.missing_count })}
        </Badge>
      )}
      {mix.unusable_count > 0 && (
        <Badge color="orange" variant="light">
          {t("health.unusable", { count: mix.unusable_count })}
        </Badge>
      )}
    </Group>
  );
}
