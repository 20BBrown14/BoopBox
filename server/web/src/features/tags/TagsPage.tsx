import {
  Button,
  Center,
  Group,
  Loader,
  Pagination,
  SegmentedControl,
  Stack,
  Text,
  Title,
} from "@mantine/core";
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
import { type Device, useAllDevices } from "../devices/api";
import { type Tag, type TagSort, useTags } from "./api";
import { openTagFrom, openTagState } from "./openTag";
import { TagPanel } from "./TagPanel";
import { boxName, SlugText, TagMapping } from "./tagText";

export const TAGS_PAGE_SIZE = 50;

const SORTS: readonly TagSort[] = [
  "id",
  "first_seen_at",
  "last_seen_at",
  "last_slug",
];
const DEFAULT_SORT: ListSort<TagSort> = {
  field: "last_seen_at",
  order: "desc",
};
const FILTERS = { mapped: "flag" } as const;

function columns(
  t: TFunction<"tags">,
  devices: readonly Device[],
): Column<Tag, TagSort>[] {
  return [
    {
      id: "uid",
      header: t("columns.uid"),
      primary: true,
      render: (tag) => (
        <Text span={true} ff="monospace">
          {tag.uid}
        </Text>
      ),
    },
    {
      id: "slug",
      header: t("columns.slug"),
      sort: { field: "last_slug" },
      render: (tag) => <SlugText slug={tag.last_slug} />,
    },
    {
      id: "mapping",
      header: t("columns.mapping"),
      render: (tag) => <TagMapping tag={tag} />,
    },
    {
      id: "lastSeen",
      header: t("columns.lastSeen"),
      sort: { field: "last_seen_at", firstOrder: "desc" },
      render: (tag) => (
        <Stack gap={0}>
          <Timestamp value={tag.last_seen_at} />
          <Text span={true} size="sm" c="dimmed">
            {boxName(devices, tag.last_seen_device_id)}
          </Text>
        </Stack>
      ),
    },
  ];
}

export function TagsPage() {
  const { t } = useTranslation("tags");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const location = useLocation();
  const navigate = useNavigate();
  const list = useListParams({
    sorts: SORTS,
    defaultSort: DEFAULT_SORT.field,
    defaultOrder: DEFAULT_SORT.order,
    filters: FILTERS,
    pageSize: TAGS_PAGE_SIZE,
  });
  const tags = useTags(list.query);
  const devices = useAllDevices();
  const unmappedOnly = list.filters.mapped === false;

  const { search } = location;
  const state: unknown = location.state;
  const openId = openTagFrom(state);
  const openTag = (id: number) =>
    void navigate({ search }, { replace: true, state: openTagState(id) });
  const closeTag = useCallback(
    () => void navigate({ search }, { replace: true, state: null }),
    [navigate, search],
  );

  const data = tags.isPlaceholderData ? undefined : tags.data;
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
  if (tags.isPending) {
    body = (
      <Center p="xl">
        <Loader aria-label={tCommon("loading")} />
      </Center>
    );
  } else if (tags.isError) {
    body = (
      <Stack align="center" p="xl">
        <Text>{errorText(tErrors, tags.error)}</Text>
        <Button onClick={() => void tags.refetch()}>{tCommon("retry")}</Button>
      </Stack>
    );
  } else {
    const { items, total, limit } = tags.data;
    body = (
      <>
        <ResponsiveList
          rows={items}
          rowKey={(tag) => tag.id}
          rowHref={(tag) => `/tags/${tag.id}`}
          onRowClick={(tag) => openTag(tag.id)}
          columns={columns(t, devices.data?.items ?? [])}
          empty={
            <Text c="dimmed">{unmappedOnly ? t("allSetUp") : t("empty")}</Text>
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
      <Title order={1}>{t("title")}</Title>
      <SegmentedControl
        aria-label={t("filter.label")}
        data={[
          { value: "all", label: t("filter.all") },
          { value: "unmapped", label: t("filter.unmapped") },
        ]}
        value={unmappedOnly ? "unmapped" : "all"}
        onChange={(value) =>
          list.setFilter("mapped", value === "unmapped" ? false : undefined)
        }
        style={{ alignSelf: "flex-start" }}
      />
      {body}
      <TagPanel tagId={openId} onClose={closeTag} />
    </Stack>
  );
}
