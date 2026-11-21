import {
  Badge,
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
import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router";
import { errorText } from "../../api/errorText";
import { type Column, ResponsiveList } from "../../components/ResponsiveList";
import { Timestamp } from "../../components/Timestamp";
import { AddUserModal } from "./AddUserModal";
import { type User, useUsers } from "./api";

export const USERS_PAGE_SIZE = 50;

const STATUS_COLOR: Record<User["status"], string> = {
  active: "green",
  pending: "yellow",
  disabled: "gray",
};

/** Anything but a whole number from 1 up is page 1. */
function pageFrom(raw: string | null): number {
  const page = Number(raw);
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

function withPage(params: URLSearchParams, page: number): URLSearchParams {
  const next = new URLSearchParams(params);
  if (page === 1) next.delete("page");
  else next.set("page", String(page));
  return next;
}

function columns(t: TFunction<"users">): Column<User>[] {
  return [
    {
      id: "name",
      header: t("columns.name"),
      primary: true,
      render: (user) => (
        <Group gap="xs" wrap="nowrap" component="span">
          <span>{user.display_name}</span>
          {user.is_owner && (
            <Badge variant="light" size="sm">
              {t("owner")}
            </Badge>
          )}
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
      render: (user) => (
        <Badge color={STATUS_COLOR[user.status]} variant="light">
          {t(`status.${user.status}`)}
        </Badge>
      ),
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
      render: (user) => <Timestamp value={user.last_login_at} />,
    },
  ];
}

export function UsersPage() {
  const { t } = useTranslation("users");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const [params, setParams] = useSearchParams();
  const [adding, { open: openAdd, close: closeAdd }] = useDisclosure(false);
  const page = pageFrom(params.get("page"));
  const users = useUsers({
    limit: USERS_PAGE_SIZE,
    offset: (page - 1) * USERS_PAGE_SIZE,
  });

  const data = users.isPlaceholderData ? undefined : users.data;
  if (data && data.items.length === 0 && data.total > 0 && page > 1) {
    const last = Math.ceil(data.total / data.limit);
    return (
      <Navigate to={{ search: `?${withPage(params, last)}` }} replace={true} />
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
          columns={columns(t)}
          empty={<Text c="dimmed">{t("empty")}</Text>}
        />
        {total > limit && (
          <Group justify="center" component="nav" aria-label={t("pages")}>
            <Pagination
              total={Math.ceil(total / limit)}
              value={page}
              onChange={(next) => setParams(withPage(params, next))}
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
      <AddUserModal opened={adding} onClose={closeAdd} />
    </Stack>
  );
}
