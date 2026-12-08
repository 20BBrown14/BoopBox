import { Badge, Group } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { Mapping } from "./api";

/** Nothing for a mapping that has entries and no problems. */
export function HealthBadges({ mapping }: { mapping: Mapping }) {
  const { t } = useTranslation("mappings");
  if (mapping.entry_count === 0) {
    return (
      <Badge color="gray" variant="light">
        {t("health.empty")}
      </Badge>
    );
  }
  if (mapping.missing_count === 0 && mapping.unusable_count === 0) return null;
  return (
    <Group gap="xs" component="span">
      {mapping.missing_count > 0 && (
        <Badge color="red" variant="light">
          {t("health.missing", { count: mapping.missing_count })}
        </Badge>
      )}
      {mapping.unusable_count > 0 && (
        <Badge color="orange" variant="light">
          {t("health.unusable", { count: mapping.unusable_count })}
        </Badge>
      )}
    </Group>
  );
}
