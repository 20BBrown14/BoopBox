import {
  Button,
  Code,
  Group,
  Modal,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { useForm } from "@mantine/form";
import { Trans, useTranslation } from "react-i18next";
import { ApiError } from "../../api/ApiError";
import { applyApiError } from "../../api/formErrors";
import { SecretReveal } from "../../components/SecretReveal";
import { cleanText } from "../users/validation";
import { useCreateDevice } from "./api";
import {
  DEVICE_ID_MAX,
  deviceIdProblem,
  deviceTextProblem,
} from "./validation";

interface AddDeviceValues {
  id: string;
  friendly_name: string;
  mqtt_account: string;
}

const EMPTY: AddDeviceValues = { id: "", friendly_name: "", mqtt_account: "" };

function FirmwareHint({ id }: { id: string }) {
  const { t } = useTranslation("devices");
  return (
    <Text size="sm">
      <Trans
        t={t}
        i18nKey="add.firmwareHint"
        values={{ id }}
        components={{ code: <Code /> }}
      />
    </Text>
  );
}

export function AddDeviceModal({
  opened,
  onClose,
  onCreated,
}: {
  opened: boolean;
  onClose: () => void;
  /** After the secrets have been shown. */
  onCreated: (id: string) => void;
}) {
  const { t } = useTranslation("devices");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const create = useCreateDevice();
  // Controlled, since the id is rewritten (lowercased) as it is typed.
  const form = useForm<AddDeviceValues>({
    mode: "controlled",
    initialValues: EMPTY,
    validateInputOnChange: ["id"],
    validate: {
      id: (value) => deviceIdProblem(t, value),
      friendly_name: (value) => deviceTextProblem(t, value),
      mqtt_account: (value) => deviceTextProblem(t, value),
    },
  });

  const cancel = () => {
    form.reset();
    create.reset();
    onClose();
  };

  const submit = (values: AddDeviceValues) =>
    create.mutate(
      {
        id: cleanText(values.id),
        friendly_name: cleanText(values.friendly_name) || null,
        mqtt_account: cleanText(values.mqtt_account) || null,
      },
      {
        onSuccess: () => {
          form.reset();
          onClose();
        },
        onError: (error) => {
          if (error instanceof ApiError && error.status === 409) {
            form.setFieldError("id", t("form.idTaken"));
          } else applyApiError(form, error, tErrors);
        },
      },
    );

  const created = create.data;
  const done = () => {
    if (!created) return;
    const { id } = created.device;
    create.reset();
    onCreated(id);
  };

  return (
    <>
      <Modal opened={opened} onClose={cancel} title={t("add.title")}>
        <form onSubmit={form.onSubmit(submit)} noValidate={true}>
          <Stack>
            <TextInput
              label={t("form.id")}
              description={t("form.idHint", { max: DEVICE_ID_MAX })}
              required={true}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              data-autofocus={true}
              styles={{ input: { fontFamily: "monospace" } }}
              {...form.getInputProps("id")}
              onChange={(event) =>
                form.setFieldValue(
                  "id",
                  event.currentTarget.value.toLowerCase(),
                )
              }
            />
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
            <Group justify="flex-end">
              <Button variant="default" onClick={cancel}>
                {tCommon("cancel")}
              </Button>
              <Button type="submit" loading={create.isPending}>
                {t("add.submit")}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
      <SecretReveal
        opened={created !== undefined}
        title={t("add.revealTitle", {
          name: created?.device.friendly_name ?? created?.device.id,
        })}
        secrets={
          created
            ? [
                { label: t("secrets.otaSecret"), value: created.ota_secret },
                {
                  label: t("secrets.deviceToken"),
                  value: created.device_token,
                },
              ]
            : []
        }
        warning={created && <FirmwareHint id={created.device.id} />}
        onDone={done}
      />
    </>
  );
}
