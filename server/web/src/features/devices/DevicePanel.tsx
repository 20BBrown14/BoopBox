import {
  Button,
  Center,
  Code,
  Group,
  Loader,
  Stack,
  Text,
} from "@mantine/core";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/ApiError";
import { errorText } from "../../api/errorText";
import { BottomPanel } from "../../components/BottomPanel";
import { useDevice } from "./api";
import { RevokedBadge } from "./RevokedBadge";

/**
 * `deviceId` is the device asked for, or null for none. The last one shown
 * stays rendered while the panel slides away.
 */
export function DevicePanel({
  deviceId,
  onClose,
}: {
  deviceId: string | null;
  onClose: () => void;
}) {
  const [shownId, setShownId] = useState(deviceId);
  if (deviceId !== null && deviceId !== shownId) setShownId(deviceId);
  if (shownId === null) return null;
  return (
    <LoadedDevicePanel
      deviceId={shownId}
      requested={deviceId !== null}
      onClose={onClose}
    />
  );
}

/**
 * Opens once the device has loaded, so an unknown id never opens it. Once
 * open, it stays open while switching devices and shows a loader in between.
 */
function LoadedDevicePanel({
  deviceId,
  requested,
  onClose,
}: {
  deviceId: string;
  requested: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation("devices");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const device = useDevice(deviceId);
  const missing =
    device.error instanceof ApiError && device.error.status === 404;
  const ready = device.data !== undefined || (device.isError && !missing);

  const [opened, setOpened] = useState(false);
  const shouldOpen = requested && !missing && (opened || ready);
  if (shouldOpen !== opened) setOpened(shouldOpen);

  useEffect(() => {
    if (requested && missing) onClose();
  }, [requested, missing, onClose]);

  let body;
  if (device.data) {
    body = (
      <Group gap="xs">
        <Text size="sm" c="dimmed">
          {t("detail.id")}
        </Text>
        <Code>{device.data.id}</Code>
      </Group>
    );
  } else if (device.isError) {
    body = (
      <Stack align="center" p="xl">
        <Text>{errorText(tErrors, device.error)}</Text>
        <Button onClick={() => void device.refetch()}>
          {tCommon("retry")}
        </Button>
      </Stack>
    );
  } else {
    body = (
      <Center p="xl">
        <Loader aria-label={tCommon("loading")} />
      </Center>
    );
  }

  return (
    <BottomPanel
      opened={opened}
      onClose={onClose}
      title={device.data?.friendly_name ?? device.data?.id ?? t("detail.title")}
      badges={device.data?.revoked && <RevokedBadge />}
    >
      {body}
    </BottomPanel>
  );
}
