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
import { IconLock, IconPlus } from "@tabler/icons-react";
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
import { AddUserModal } from "./AddUserModal";
import { type User, type UserSort, useUsers } from "./api";
import { openUserFrom, openUserState } from "./openUser";
import { OwnerBadge, StatusBadge } from "./UserBadges";
import { UserPanel } from "./UserPanel";

export const USERS_PAGE_SIZE = 50;

const SORTS: readonly UserSort[] = ["id", "display_name", "last_login_at"];
const DEFAULT_SORT: ListSort<UserSort> = { field: "id", order: "asc" };

function columns(t: TFunction<"users">): Column<User, UserSort>[] {
  return [
    {
      id: "name",
      header: t("columns.name"),
      primary: true,
      sort: { field: "display_name" },
      render: (user) => (
        <Group gap="xs" wrap="nowrap" component="span">
          <span>{user.display_name}</span>
          {user.is_owner && <OwnerBadge />}
        </Group>
      ),
    },
    {
      id: "login",
      header: t("columns.login"),
      render: ({ login }) =>
        login === null ? (
          <Text span={true} size="sm" c="dimmed">
            {t("noLogin")}
          </Text>
        ) : login.provider === "local" ? (
          login.username
        ) : (
          (login.label ?? login.provider)
        ),
    },
    {
      id: "status",
      header: t("columns.status"),
      render: (user) => <StatusBadge status={user.status} />,
    },
    {
      id: "locked",
      header: t("columns.locked"),
      render: (user) =>
        user.locked && (
          <IconLock size={18} role="img" aria-label={t("locked")} />
        ),
    },
    {
      id: "lastLogin",
      header: t("columns.lastLogin"),
      sort: { field: "last_login_at", firstOrder: "desc" },
      render: (user) => <Timestamp value={user.last_login_at} />,
    },
  ];
}

export function UsersPage() {
  const { t } = useTranslation("users");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const location = useLocation();
  const navigate = useNavigate();
  const [adding, { open: openAdd, close: closeAdd }] = useDisclosure(false);
  const list = useListParams({
    sorts: SORTS,
    defaultSort: DEFAULT_SORT.field,
    defaultOrder: DEFAULT_SORT.order,
    pageSize: USERS_PAGE_SIZE,
  });
  const users = useUsers(list.query);

  const { search } = location;
  const state: unknown = location.state;
  const openId = openUserFrom(state);
  const openUser = (id: number) =>
    void navigate({ search }, { replace: true, state: openUserState(id) });
  const closeUser = useCallback(
    () => void navigate({ search }, { replace: true, state: null }),
    [navigate, search],
  );

  const data = users.isPlaceholderData ? undefined : users.data;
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
  if (users.isPending) {
    body = (
      <Center p="xl">
        <Loader aria-label={tCommon("loading")} />
      </Center>
    );
  } else if (users.isError) {
    body = (
      <Stack align="center" p="xl">
        <Text>{errorText(tErrors, users.error)}</Text>
        <Button onClick={() => void users.refetch()}>{tCommon("retry")}</Button>
      </Stack>
    );
  } else {
    const { items, total, limit } = users.data;
    body = (
      <>
        <ResponsiveList
          rows={items}
          rowKey={(user) => user.id}
          rowHref={(user) => `/users/${user.id}`}
          onRowClick={(user) => openUser(user.id)}
          columns={columns(t)}
          empty={<Text c="dimmed">{t("empty")}</Text>}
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
        <Button leftSection={<IconPlus size={18} />} onClick={openAdd}>
          {t("add.open")}
        </Button>
      </Group>
      {body}
      <AddUserModal opened={adding} onClose={closeAdd} onCreated={openUser} />
      <UserPanel userId={openId} onClose={closeUser} />
    </Stack>
  );
}
