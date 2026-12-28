import {
  ActionIcon,
  Alert,
  Button,
  CopyButton,
  Group,
  MultiSelect,
  Radio,
  SimpleGrid,
  Stack,
  Switch,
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
import { useMe } from "../auth/api";
import { type Device, useAllDevices } from "../devices/api";
import {
  type MixDetail,
  type PlayOrder,
  type PlayType,
  useCheckMix,
  useSaveMix,
} from "./api";
import { draftOf, type MixDraft, saveBody } from "./draft";
import { EntriesSection } from "./EntriesSection";
import { MixDangerZone } from "./MixDangerZone";
import classes from "./MixEditor.module.css";
import { MixOwnerField } from "./MixOwnerField";
import { nameProblem } from "./validation";
import { WriteToTag } from "./WriteToTag";

const PLAY_ORDERS: readonly PlayOrder[] = ["random", "sequential"];
const PLAY_TYPES: readonly PlayType[] = ["one", "all", "all_repeat"];

/** Boxes the user can see by name; any other listed id as itself. */
function boxOptions(
  t: TFunction<"mixes">,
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

function readOnlyBoxes(
  t: TFunction<"mixes">,
  mix: MixDetail,
  devices: readonly Device[],
): string {
  if (mix.all_devices) return t("boxScope.all");
  if (mix.device_ids.length === 0) return t("boxes.none");
  const names = new Map(
    devices.map((device) => [device.id, device.friendly_name ?? device.id]),
  );
  return mix.device_ids.map((id) => names.get(id) ?? id).join(", ");
}

/**
 * The whole mix as one draft. It's built once from `mix`; the panel
 * remounts it to start over, so a background refetch never resets it.
 */
export function MixEditor({
  mix,
  onDirtyChange,
  onSaved,
  onReload,
  onGone,
  focusWriteTag = false,
}: {
  mix: MixDetail;
  onDirtyChange: (dirty: boolean) => void;
  /** After a save or an owner change: the panel rebuilds from the server. */
  onSaved: () => void;
  onReload: () => void;
  onGone: () => void;
  /** Focus Write to tag once it shows, as after a copy. */
  focusWriteTag?: boolean;
}) {
  const { t } = useTranslation("mixes");
  const { t: tErrors } = useTranslation("errors");
  const { data: me } = useMe();
  const readOnly = !mix.can_edit;
  const serverOwner = me?.is_owner === true;
  const showOwner = !serverOwner && mix.owner.id !== me?.id;
  // The copy the draft started from. `mix` follows background refetches,
  // and saving against those would overwrite someone else's changes.
  const [base, setBase] = useState(mix);
  const save = useSaveMix(mix.id);
  const check = useCheckMix(mix.id);
  const devices = useAllDevices();
  const form = useForm<MixDraft>({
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

  const submit = (draft: MixDraft) => {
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
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            {readOnly ? (
              <Field label={t("form.name")}>{mix.name}</Field>
            ) : (
              <TextInput
                label={t("form.name")}
                required={true}
                autoComplete="off"
                {...form.getInputProps("name")}
              />
            )}
            <Field label={t("detail.slug")}>
              <Group gap="xs" wrap="nowrap">
                <Text span={true} ff="monospace">
                  {mix.slug}
                </Text>
                <CopyButton value={mix.slug}>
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
            {serverOwner && (
              <MixOwnerField mix={mix} dirty={dirty} onChanged={onSaved} />
            )}
            {showOwner && (
              <Field label={t("editor.owner")}>{mix.owner.display_name}</Field>
            )}
            {readOnly ? (
              <Field label={t("editor.public")}>
                {mix.public ? t("editor.yes") : t("editor.no")}
              </Field>
            ) : (
              <Switch
                label={t("editor.public")}
                description={t("editor.publicHint")}
                {...form.getInputProps("public", { type: "checkbox" })}
              />
            )}
          </SimpleGrid>
          <WriteToTag mix={mix} onGone={gone} focusOnShow={focusWriteTag} />
        </Section>

        <EntriesSection
          form={form}
          checking={check.isPending}
          onCheck={runCheck}
          readOnly={readOnly}
        />

        <Section title={t("editor.playback")} order={3}>
          {readOnly ? (
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <Field label={t("editor.playOrder")}>
                {t(`playOrder.${mix.play_order}`)}
              </Field>
              <Field label={t("editor.playType")}>
                {t(`playType.${mix.play_type}`)}
              </Field>
            </SimpleGrid>
          ) : (
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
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
            </SimpleGrid>
          )}
        </Section>

        <Section title={t("editor.boxes")} order={3}>
          {readOnly ? (
            <Field label={t("boxScope.pick")}>
              {readOnlyBoxes(t, mix, devices.data?.items ?? [])}
            </Field>
          ) : (
            <>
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
            </>
          )}
          {!form.values.all_devices && mix.hidden_device_count > 0 && (
            <Text size="sm" c="dimmed">
              {t("boxScope.hidden", { count: mix.hidden_device_count })}
            </Text>
          )}
        </Section>

        {!readOnly && (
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
        )}

        {!readOnly && (
          <MixDangerZone
            mix={mix}
            onDeleted={() => {
              onDirtyChange(false);
              onGone();
            }}
          />
        )}
      </Stack>
    </form>
  );
}
