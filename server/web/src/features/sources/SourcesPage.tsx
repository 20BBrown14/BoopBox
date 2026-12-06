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
import { Navigate, useLocation, useNavigate } from "react-router";
import { errorText } from "../../api/errorText";
import {
  type Column,
  type ListSort,
  ResponsiveList,
} from "../../components/ResponsiveList";
import { useListParams } from "../../lib/listParams";
import { AddSourceModal } from "./AddSourceModal";
import { type Source, type SourceSort, useSources } from "./api";
import { openSourceFrom, openSourceState } from "./openSource";
import { SourceBadges } from "./SourceBadges";
import { SourcePanel } from "./SourcePanel";
import { typeLabel } from "./sourceText";

export const SOURCES_PAGE_SIZE = 50;

const SORTS: readonly SourceSort[] = ["id", "name"];
const DEFAULT_SORT: ListSort<SourceSort> = { field: "name", order: "asc" };

function columns(t: TFunction<"sources">): Column<Source, SourceSort>[] {
  return [
    {
      id: "name",
      header: t("columns.name"),
      primary: true,
      sort: { field: "name" },
      render: (source) => source.name,
    },
    {
      id: "type",
      header: t("columns.type"),
      render: (source) => typeLabel(t, source.type),
    },
    {
      id: "url",
      header: t("columns.url"),
      render: (source) => (
        <Text span={true} size="sm" ff="monospace">
          {source.base_url}
        </Text>
      ),
    },
    {
      id: "status",
      header: t("columns.status"),
      render: (source) => <SourceBadges source={source} />,
    },
  ];
}

export function SourcesPage() {
  const { t } = useTranslation("sources");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const location = useLocation();
  const navigate = useNavigate();
  const [adding, { open: openAdd, close: closeAdd }] = useDisclosure(false);
  const list = useListParams({
    sorts: SORTS,
    defaultSort: DEFAULT_SORT.field,
    defaultOrder: DEFAULT_SORT.order,
    pageSize: SOURCES_PAGE_SIZE,
  });
  const sources = useSources(list.query);

  const { search } = location;
  const state: unknown = location.state;
  const openId = openSourceFrom(state);
  const openSource = (id: number) =>
    void navigate({ search }, { replace: true, state: openSourceState(id) });
  const closeSource = useCallback(
    () => void navigate({ search }, { replace: true, state: null }),
    [navigate, search],
  );

  const data = sources.isPlaceholderData ? undefined : sources.data;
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
  if (sources.isPending) {
    body = (
      <Center p="xl">
        <Loader aria-label={tCommon("loading")} />
      </Center>
    );
  } else if (sources.isError) {
    body = (
      <Stack align="center" p="xl">
        <Text>{errorText(tErrors, sources.error)}</Text>
        <Button onClick={() => void sources.refetch()}>
          {tCommon("retry")}
        </Button>
      </Stack>
    );
  } else {
    const { items, total, limit } = sources.data;
    body = (
      <>
        <ResponsiveList
          rows={items}
          rowKey={(source) => source.id}
          rowHref={(source) => `/sources/${source.id}`}
          onRowClick={(source) => openSource(source.id)}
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
      <AddSourceModal
        opened={adding}
        onClose={closeAdd}
        onCreated={openSource}
      />
      <SourcePanel sourceId={openId} onClose={closeSource} />
    </Stack>
  );
}
