import { Text } from "@mantine/core";
import { modals } from "@mantine/modals";
import i18n from "../i18n";

/** Resolves true when the user chooses to drop unsaved changes. */
export function confirmDiscard(): Promise<boolean> {
  const t = i18n.getFixedT(null, "common");
  return new Promise((resolve) => {
    modals.openConfirmModal({
      title: t("discardChanges.title"),
      children: <Text size="sm">{t("discardChanges.message")}</Text>,
      labels: {
        confirm: t("discardChanges.confirm"),
        cancel: t("discardChanges.keep"),
      },
      confirmProps: { color: "red" },
      onConfirm: () => resolve(true),
      // Also fires after a confirm, when the promise is already settled.
      onClose: () => resolve(false),
    });
  });
}
