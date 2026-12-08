import {
  ActionIcon,
  Alert,
  Button,
  CopyButton,
  Group,
  MultiSelect,
  Radio,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from "@mantine/core";
import { useForm } from "@mantine/form";
import { useWindowEvent } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { IconCheck, IconCopy } from "@tabler/icons-react";
import type { TFunction } from "i18next";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/ApiError";
import { errorText } from "../../api/errorText";
import { applyApiError } from "../../api/formErrors";
import { Field } from "../../components/Field";
import { Section } from "../../components/Section";
import { type Device, useAllDevices } from "../devices/api";
import {
  type MappingDetail,
  type PlayOrder,
  type PlayType,
  useCheckMapping,
  useSaveMapping,
} from "./api";
import { draftOf, type MappingDraft, saveBody } from "./draft";
import { EntriesSection } from "./EntriesSection";
import { MappingDangerZone } from "./MappingDangerZone";
import classes from "./MappingEditor.module.css";
import { nameProblem } from "./validation";
import { WriteToTag } from "./WriteToTag";

const PLAY_ORDERS: readonly PlayOrder[] = ["random", "sequential"];
const PLAY_TYPES: readonly PlayType[] = ["one", "all", "all_repeat"];

/** Boxes the user can see by name; any other listed id as itself. */
function boxOptions(
  t: TFunction<"mappings">,
  devices: readonly Device[],
  listed: readonly string[],
) {
  const known = new Set(devices.map((device) => device.id));
  return [
    ...devices.map((device) => {
      const name = device.friendly_name ?? device.id;
      return {
        value: device.id,
        label: device.revoked ? t("boxScope.revoked", { name }) : name,
      };
    }),
    ...listed
      .filter((id) => !known.has(id))
      .map((id) => ({ value: id, label: id })),
  ];
}

/**
 * The whole mapping as one draft. It's built once from `mapping`; the panel
 * remounts it to start over, so a background refetch never resets it.
 */
export function MappingEditor({
  mapping,
  onDirtyChange,
  onSaved,
  onReload,
  onGone,
}: {
  mapping: MappingDetail;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: () => void;
  onReload: () => void;
  onGone: () => void;
}) {
  const { t } = useTranslation("mappings");
  const { t: tErrors } = useTranslation("errors");
  // The copy the draft started from. `mapping` follows background refetches,
  // and saving against those would overwrite someone else's changes.
  const [base, setBase] = useState(mapping);
  const save = useSaveMapping(mapping.id);
  const check = useCheckMapping(mapping.id);
  const devices = useAllDevices();
  const form = useForm<MappingDraft>({
    mode: "controlled",
    initialValues: draftOf(base),
    validate: { name: (value) => nameProblem(t, value) },
  });
  const dirty = form.isDirty();
  const conflict =
    save.error instanceof ApiError &&
    save.error.status === 409 &&
    save.error.field === undefined;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  useWindowEvent("beforeunload", (event) => {
    if (dirty) event.preventDefault();
  });

  const gone = () => {
    notifications.show({ color: "red", message: t("editor.gone") });
    onDirtyChange(false);
    onGone();
  };

  const runCheck = () => {
    check.mutate(undefined, {
      onSuccess: (checked) => {
        notifications.show({ color: "green", message: t("entries.checked") });
        // Edits made while it ran are kept; the results show after Save.
        if (form.isDirty()) return;
        // In place rather than remounting, so focus stays on Check entries.
        setBase(checked);
        form.setInitialValues(draftOf(checked));
        form.setValues(draftOf(checked));
      },
      onError: (error) => {
        if (error instanceof ApiError && error.status === 404) {
          gone();
          return;
        }
        applyApiError(form, error, tErrors);
      },
    });
  };

  const submit = (draft: MappingDraft) => {
    save.mutate(saveBody(base, draft), {
      onSuccess: () => {
        notifications.show({ color: "green", message: t("editor.saved") });
        onSaved();
      },
      onError: (error) => {
        if (!(error instanceof ApiError)) {
          applyApiError(form, error, tErrors);
          return;
        }
        if (error.status === 409 && error.field === undefined) return;
        if (error.status === 404) {
          gone();
          return;
        }
        if (error.field?.startsWith("device_ids.")) {
          form.setFieldError("device_ids", errorText(tErrors, error));
          return;
        }
        applyApiError(form, error, tErrors);
      },
    });
  };

  return (
    <form onSubmit={form.onSubmit(submit)} noValidate={true}>
      <Stack>
        {conflict && (
          <Alert color="yellow" title={t("editor.conflict")}>
            <Button size="xs" variant="light" onClick={onReload}>
              {t("editor.reload")}
            </Button>
          </Alert>
        )}
        <Section title={t("editor.details")} order={3}>
          <TextInput
            label={t("form.name")}
            required={true}
            autoComplete="off"
            {...form.getInputProps("name")}
          />
          <Field label={t("detail.slug")}>
            <Group gap="xs" wrap="nowrap">
              <Text span={true} ff="monospace">
                {mapping.slug}
              </Text>
              <CopyButton value={mapping.slug}>
                {({ copied, copy }) => (
                  <Tooltip
                    label={
                      copied ? t("editor.slugCopied") : t("editor.copySlug")
                    }
                  >
                    <ActionIcon
                      variant="subtle"
                      color={copied ? "teal" : "gray"}
                      aria-label={t("editor.copySlug")}
                      onClick={copy}
                    >
                      {copied ? (
                        <IconCheck size={16} />
                      ) : (
                        <IconCopy size={16} />
                      )}
                    </ActionIcon>
                  </Tooltip>
                )}
              </CopyButton>
            </Group>
          </Field>
          <WriteToTag mapping={mapping} onGone={gone} />
        </Section>

        <Section title={t("editor.playback")} order={3}>
          <Radio.Group
            label={t("editor.playOrder")}
            {...form.getInputProps("play_order")}
          >
            <Stack gap="xs" mt="xs">
              {PLAY_ORDERS.map((order) => (
                <Radio
                  key={order}
                  value={order}
                  label={t(`playOrder.${order}`)}
                  description={t(`playOrderHint.${order}`)}
                />
              ))}
            </Stack>
          </Radio.Group>
          <Radio.Group
            label={t("editor.playType")}
            {...form.getInputProps("play_type")}
          >
            <Stack gap="xs" mt="xs">
              {PLAY_TYPES.map((type) => (
                <Radio
                  key={type}
                  value={type}
                  label={t(`playType.${type}`)}
                  description={t(`playTypeHint.${type}`)}
                />
              ))}
            </Stack>
          </Radio.Group>
        </Section>

        <Section title={t("editor.boxes")} order={3}>
          <Radio.Group
            aria-label={t("editor.boxes")}
            value={form.values.all_devices ? "all" : "some"}
            onChange={(value) =>
              form.setFieldValue("all_devices", value === "all")
            }
          >
            <Stack gap="xs">
              <Radio value="all" label={t("boxScope.all")} />
              <Radio
                value="some"
                label={t("boxScope.some")}
                description={t("boxScope.someHint")}
              />
            </Stack>
          </Radio.Group>
          {!form.values.all_devices && (
            <MultiSelect
              label={t("boxScope.pick")}
              data={boxOptions(
                t,
                devices.data?.items ?? [],
                form.values.device_ids,
              )}
              searchable={true}
              {...form.getInputProps("device_ids")}
            />
          )}
        </Section>

        <EntriesSection
          form={form}
          checking={check.isPending}
          onCheck={runCheck}
        />

        <Group justify="flex-end" className={classes.saveBar}>
          <Button
            variant="default"
            disabled={!dirty || save.isPending}
            onClick={() => {
              save.reset();
              form.reset();
            }}
          >
            {t("editor.discard")}
          </Button>
          <Button type="submit" disabled={!dirty} loading={save.isPending}>
            {t("editor.save")}
          </Button>
        </Group>

        <MappingDangerZone
          mapping={mapping}
          onDeleted={() => {
            onDirtyChange(false);
            onGone();
          }}
        />
      </Stack>
    </form>
  );
}
