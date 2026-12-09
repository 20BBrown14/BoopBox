import { Badge } from "@mantine/core";
import { useTranslation } from "react-i18next";

export function RevokedBadge() {
  const { t } = useTranslation("devices");
  return (
    <Badge color="red" variant="light">
      {t("revoked")}
    </Badge>
  );
}
