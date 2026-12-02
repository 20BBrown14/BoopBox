import { Button, Group, TextInput } from "@mantine/core";
import { useForm } from "@mantine/form";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { applyApiError } from "../../api/formErrors";
import { Section } from "../../components/Section";
import { cleanText } from "../users/validation";
import { type Device, type DeviceUpdate, useUpdateDevice } from "./api";
import { deviceTextProblem } from "./validation";

interface EditValues {
  friendly_name: string;
  mqtt_account: string;
}

/** The fields whose cleaned value differs from the server's. */
function changedFields(values: EditValues, device: Device): DeviceUpdate {
  const changes: DeviceUpdate = {};
  const friendlyName = cleanText(values.friendly_name) || null;
  if (friendlyName !== device.friendly_name) {
    changes.friendly_name = friendlyName;
  }
  const mqttAccount = cleanText(values.mqtt_account) || null;
  if (mqttAccount !== device.mqtt_account) changes.mqtt_account = mqttAccount;
  return changes;
}

/**
 * Starts from the device it's given. The parent keys it by the server's
 * values, so a change from the server, a save included, starts a fresh form.
 */
export function EditSection({ device }: { device: Device }) {
  const { t } = useTranslation("devices");
  const { t: tErrors } = useTranslation("errors");
  const update = useUpdateDevice(device.id);
  const form = useForm<EditValues>({
    mode: "controlled",
    initialValues: {
      friendly_name: device.friendly_name ?? "",
      mqtt_account: device.mqtt_account ?? "",
    },
    validate: {
      friendly_name: (value) => deviceTextProblem(t, value),
      mqtt_account: (value) => deviceTextProblem(t, value),
    },
  });
  const changes = changedFields(form.values, device);
  const unchanged = Object.keys(changes).length === 0;

  // mutateAsync rather than mutate's callbacks: a successful save remounts
  // this form, and mutate's callbacks don't run once it has unmounted.
  const save = () => {
    if (unchanged) return;
    void update.mutateAsync(changes).then(
      () => notifications.show({ color: "green", message: t("edit.saved") }),
      (error: unknown) => applyApiError(form, error, tErrors),
    );
  };

  return (
    <Section title={t("edit.title")} order={3}>
      <form onSubmit={form.onSubmit(save)} noValidate={true}>
        <Group align="flex-start">
          <TextInput
            label={t("form.friendlyName")}
            description={t("form.optional")}
            autoComplete="off"
            {...form.getInputProps("friendly_name")}
          />
          <TextInput
            label={t("form.mqttAccount")}
            description={t("form.mqttAccountHint")}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            {...form.getInputProps("mqtt_account")}
          />
        </Group>
        <Group mt="md">
          <Button type="submit" disabled={unchanged} loading={update.isPending}>
            {t("edit.save")}
          </Button>
        </Group>
      </form>
    </Section>
  );
}
