import { Button, Group, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { globalReaction } from "../../api/queryClient";
import { Section } from "../../components/Section";
import { type Device, useSendCommand } from "./api";
import { COMMAND_ICONS, isKnownCommand } from "./commands";

/** One button per command the box says it accepts. */
export function ControlsSection({ device }: { device: Device }) {
  const { t } = useTranslation("devices");
  const { t: tErrors } = useTranslation("errors");
  const send = useSendCommand(device.id);
  const { status } = device;
  const online = status?.online === true;
  const commands = status?.commands ?? [];
  if (online && commands.length === 0) return null;

  const run = (name: string) =>
    send.mutate(name, {
      onError: (error) => {
        if (globalReaction(error) !== null) return;
        notifications.show({
          color: "red",
          message: errorText(tErrors, error),
        });
      },
    });

  return (
    <Section title={t("controls.title")} order={3}>
      {!online && (
        <Text size="sm" c="dimmed">
          {t("controls.offline")}
        </Text>
      )}
      {commands.length > 0 && (
        <Group gap="xs">
          {commands.map((name) => {
            const Icon = isKnownCommand(name) ? COMMAND_ICONS[name] : null;
            return (
              <Button
                key={name}
                variant="default"
                leftSection={Icon && <Icon size={18} />}
                disabled={!online}
                loading={send.isPending && send.variables === name}
                onClick={() => run(name)}
              >
                {isKnownCommand(name) ? t(`commands.${name}`) : name}
              </Button>
            );
          })}
        </Group>
      )}
    </Section>
  );
}
