import {
  Button,
  Center,
  Group,
  Loader,
  Pagination,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconPlus } from "@tabler/icons-react";
import type { TFunction } from "i18next";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import {
  Navigate,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router";
import { errorText } from "../../api/errorText";
import { type Column, ResponsiveList } from "../../components/ResponsiveList";
import { Timestamp } from "../../components/Timestamp";
import { pageFrom, withPage } from "../../lib/pageParam";
import { useCan } from "../auth/can";
import { AddDeviceModal } from "./AddDeviceModal";
import { type Device, useDevices } from "./api";
import { DevicePanel } from "./DevicePanel";
import { openDeviceFrom, openDeviceState } from "./openDevice";
import { RevokedBadge } from "./RevokedBadge";

export const DEVICES_PAGE_SIZE = 50;

function columns(t: TFunction<"devices">): Column<Device>[] {
  return [
    {
      id: "name",
      header: t("columns.name"),
      primary: true,
      render: (device) => (
        <span>
          <span>{device.friendly_name ?? device.id}</span>
          {device.friendly_name !== null && (
            <Text
              component="span"
              display="block"
              size="xs"
              c="dimmed"
              ff="monospace"
            >
              {device.id}
            </Text>
          )}
        </span>
      ),
    },
    {
      id: "status",
      header: t("columns.status"),
      render: (device) => device.revoked && <RevokedBadge />,
    },
    {
      id: "lastSeen",
      header: t("columns.lastSeen"),
      render: (device) => <Timestamp value={device.last_seen_at} />,
    },
    {
      id: "firmware",
      header: t("columns.firmware"),
      render: ({ firmware_version }) =>
        firmware_version ?? (
          <Text span={true} size="sm" c="dimmed">
            {t("unknown")}
          </Text>
        ),
    },
  ];
}

export function DevicesPage() {
  const { t } = useTranslation("devices");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const can = useCan();
  const manage = can("devices.manage");
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [adding, { open: openAdd, close: closeAdd }] = useDisclosure(false);
  const page = pageFrom(params.get("page"));
  const devices = useDevices({
    limit: DEVICES_PAGE_SIZE,
    offset: (page - 1) * DEVICES_PAGE_SIZE,
  });

  const { search } = location;
  const state: unknown = location.state;
  const openId = openDeviceFrom(state);
  const openDevice = (id: string) =>
    void navigate({ search }, { replace: true, state: openDeviceState(id) });
  const closeDevice = useCallback(
    () => void navigate({ search }, { replace: true, state: null }),
    [navigate, search],
  );

  const data = devices.isPlaceholderData ? undefined : devices.data;
  if (data && data.items.length === 0 && data.total > 0 && page > 1) {
    const last = Math.ceil(data.total / data.limit);
    return (
      <Navigate
        to={{ search: `?${withPage(params, last)}` }}
        replace={true}
        state={state}
      />
    );
  }

  let body;
  if (devices.isPending) {
    body = (
      <Center p="xl">
        <Loader aria-label={tCommon("loading")} />
      </Center>
    );
  } else if (devices.isError) {
    body = (
      <Stack align="center" p="xl">
        <Text>{errorText(tErrors, devices.error)}</Text>
        <Button onClick={() => void devices.refetch()}>
          {tCommon("retry")}
        </Button>
      </Stack>
    );
  } else {
    const { items, total, limit } = devices.data;
    body = (
      <>
        <ResponsiveList
          rows={items}
          rowKey={(device) => device.id}
          rowHref={(device) => `/devices/${encodeURIComponent(device.id)}`}
          onRowClick={(device) => openDevice(device.id)}
          columns={columns(t)}
          empty={
            <Text c="dimmed">
              {manage ? t("empty.manage") : t("empty.view")}
            </Text>
          }
        />
        {total > limit && (
          <Group justify="center" component="nav" aria-label={t("pages")}>
            <Pagination
              total={Math.ceil(total / limit)}
              value={page}
              onChange={(next) => setParams(withPage(params, next), { state })}
            />
          </Group>
        )}
      </>
    );
  }

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={1}>{t("title")}</Title>
        {manage && (
          <Button leftSection={<IconPlus size={18} />} onClick={openAdd}>
            {t("add.open")}
          </Button>
        )}
      </Group>
      {body}
      {manage && (
        <AddDeviceModal
          opened={adding}
          onClose={closeAdd}
          onCreated={openDevice}
        />
      )}
      <DevicePanel deviceId={openId} onClose={closeDevice} />
    </Stack>
  );
}
