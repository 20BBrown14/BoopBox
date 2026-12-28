import {
  Box,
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
import { Navigate, useLocation, useNavigate } from "react-router";
import { errorText } from "../../api/errorText";
import {
  type Column,
  type ListSort,
  ResponsiveList,
} from "../../components/ResponsiveList";
import { Timestamp } from "../../components/Timestamp";
import { useListParams } from "../../lib/listParams";
import { useCan } from "../auth/can";
import { AddDeviceModal } from "./AddDeviceModal";
import { type Device, type DeviceSort, useDevices } from "./api";
import { DevicePanel } from "./DevicePanel";
import { openDeviceFrom, openDeviceState } from "./openDevice";
import { RevokedBadge } from "./RevokedBadge";

export const DEVICES_PAGE_SIZE = 50;

const SORTS: readonly DeviceSort[] = ["id", "name", "last_seen_at"];
const DEFAULT_SORT: ListSort<DeviceSort> = { field: "id", order: "asc" };

function OnlineDot({ device }: { device: Device }) {
  const { t } = useTranslation("devices");
  if (device.status === null) return null;
  const online = device.status.online;
  return (
    <Box
      component="span"
      role="img"
      aria-label={online ? t("status.online") : t("status.offline")}
      display="inline-block"
      w={8}
      h={8}
      mr={6}
      bg={online ? "green.6" : "gray.5"}
      style={{ borderRadius: "50%", verticalAlign: "middle" }}
    />
  );
}

function columns(t: TFunction<"devices">): Column<Device, DeviceSort>[] {
  return [
    {
      id: "name",
      header: t("columns.name"),
      primary: true,
      sort: { field: "name" },
      render: (device) => (
        <span>
          <OnlineDot device={device} />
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
      id: "player",
      header: t("columns.player"),
      render: ({ status }) =>
        status?.online && status.player && t(`player.${status.player}`),
    },
    {
      id: "lastSeen",
      header: t("columns.lastSeen"),
      sort: { field: "last_seen_at", firstOrder: "desc" },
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
  const location = useLocation();
  const navigate = useNavigate();
  const [adding, { open: openAdd, close: closeAdd }] = useDisclosure(false);
  const list = useListParams({
    sorts: SORTS,
    defaultSort: DEFAULT_SORT.field,
    defaultOrder: DEFAULT_SORT.order,
    pageSize: DEVICES_PAGE_SIZE,
  });
  const devices = useDevices(list.query);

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
  if (data && data.items.length === 0 && data.total > 0 && list.page > 1) {
    const last = Math.ceil(data.total / data.limit);
    return (
      <Navigate
        to={{ search: list.pageSearch(last) }}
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
          sort={{ field: list.sort, order: list.order }}
          defaultSort={DEFAULT_SORT}
          onSortChange={({ field, order }) => list.setSort(field, order)}
        />
        {total > limit && (
          <Group justify="center" component="nav" aria-label={t("pages")}>
            <Pagination
              total={Math.ceil(total / limit)}
              value={list.page}
              onChange={list.setPage}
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
