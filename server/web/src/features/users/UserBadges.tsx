import { Badge } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { User } from "./api";

const STATUS_COLOR: Record<User["status"], string> = {
  active: "green",
  pending: "yellow",
  disabled: "gray",
};

export function OwnerBadge() {
  const { t } = useTranslation("users");
  return (
    <Badge variant="light" size="sm">
      {t("owner")}
    </Badge>
  );
}

export function StatusBadge({ status }: { status: User["status"] }) {
  const { t } = useTranslation("users");
  return (
    <Badge color={STATUS_COLOR[status]} variant="light">
      {t(`status.${status}`)}
    </Badge>
  );
}
