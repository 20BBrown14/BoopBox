import { Button, Group, Select } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/ApiError";
import { errorText } from "../../api/errorText";
import { globalReaction } from "../../api/queryClient";
import { useCan } from "../auth/can";
import { type Device, useAllDevices } from "../devices/api";
import { type MixDetail, useWriteTag } from "./api";

const nameOf = (device: Device) => device.friendly_name ?? device.id;

/**
 * Outside the draft: the slug can't change, so this works with unsaved
 * changes and never touches the form. Hidden without a box to send to.
 * `focusOnShow` focuses the box select once it appears.
 */
export function WriteToTag({
  mix,
  onGone,
  focusOnShow = false,
}: {
  mix: MixDetail;
  onGone: () => void;
  focusOnShow?: boolean;
}) {
  const { t } = useTranslation("mixes");
  const { t: tErrors } = useTranslation("errors");
  const can = useCan();
  const devices = useAllDevices();
  const write = useWriteTag(mix.id);
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const focused = useRef(false);
  const focusRef = useCallback(
    (node: HTMLInputElement | null) => {
      if (node === null || !focusOnShow || focused.current) return;
      focused.current = true;
      node.focus();
    },
    [focusOnShow],
  );

  const boxes = (devices.data?.items ?? []).filter(
    (device) => !device.revoked && can("device.control", device.id),
  );
  if (boxes.length === 0) return null;
  let box = boxes.find((device) => device.id === chosen);
  if (box === undefined && boxes.length === 1) box = boxes[0];

  const send = (target: Device) => {
    setError(null);
    write.mutate(target.id, {
      onSuccess: () =>
        notifications.show({
          color: "green",
          message: t("writeTag.sent", { name: nameOf(target) }),
        }),
      onError: (err) => {
        if (!(err instanceof ApiError)) {
          notifications.show({
            color: "red",
            message: errorText(tErrors, err),
          });
          return;
        }
        if (err.status === 404) return onGone();
        if (err.field === "device_id") {
          setError(errorText(tErrors, err));
          return;
        }
        if (globalReaction(err) !== null) return;
        notifications.show({ color: "red", message: errorText(tErrors, err) });
      },
    });
  };

  return (
    <Group align="flex-end" gap="xs" wrap="nowrap">
      <Select
        ref={focusRef}
        label={t("writeTag.label")}
        description={t("writeTag.hint")}
        placeholder={t("writeTag.placeholder")}
        data={boxes.map((device) => ({
          value: device.id,
          label: nameOf(device),
        }))}
        value={box?.id ?? null}
        onChange={(value) => {
          setChosen(value);
          setError(null);
        }}
        allowDeselect={false}
        searchable={true}
        error={error}
        style={{ flex: 1 }}
      />
      <Button
        variant="default"
        disabled={box === undefined}
        loading={write.isPending}
        onClick={() => {
          if (box) send(box);
        }}
      >
        {t("writeTag.send")}
      </Button>
    </Group>
  );
}
