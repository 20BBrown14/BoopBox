import { Stack, Text } from "@mantine/core";
import { modals } from "@mantine/modals";
import i18n from "../../i18n";

interface ConfirmChangeOptions {
  title: string;
  messages: string[];
  confirmLabel: string;
  /** Red, for a change that deletes data. */
  danger: boolean;
}

/** Resolves true on confirm, false on cancel or any other close. */
export function confirmChange({
  title,
  messages,
  confirmLabel,
  danger,
}: ConfirmChangeOptions): Promise<boolean> {
  const t = i18n.getFixedT(null, "common");
  return new Promise((resolve) => {
    modals.openConfirmModal({
      title,
      children: (
        <Stack gap="xs">
          {messages.map((message) => (
            <Text key={message} size="sm">
              {message}
            </Text>
          ))}
        </Stack>
      ),
      labels: { confirm: confirmLabel, cancel: t("cancel") },
      confirmProps: danger ? { color: "red" } : {},
      onConfirm: () => resolve(true),
      // Also fires after a confirm, when the promise is already settled.
      onClose: () => resolve(false),
    });
  });
}
