import {
  Button,
  Center,
  CloseButton,
  Group,
  Loader,
  Pagination,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { useDebouncedCallback, useDisclosure } from "@mantine/hooks";
import { IconPlus, IconSearch } from "@tabler/icons-react";
import type { TFunction } from "i18next";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation, useNavigate } from "react-router";
import { errorText } from "../../api/errorText";
import { confirmDiscard } from "../../components/confirmDiscard";
import {
  type Column,
  type ListSort,
  ResponsiveList,
} from "../../components/ResponsiveList";
import { Timestamp } from "../../components/Timestamp";
import { useListParams } from "../../lib/listParams";
import { AddMappingModal } from "./AddMappingModal";
import { type Mapping, type MappingSort, useMappings } from "./api";
import { HealthBadges } from "./HealthBadges";
import { MappingPanel } from "./MappingPanel";
import { boxesText, playbackText } from "./mappingText";
import { openMappingFrom, openMappingState } from "./openMapping";

export const MAPPINGS_PAGE_SIZE = 50;
export const SEARCH_DEBOUNCE_MS = 300;

const SORTS: readonly MappingSort[] = ["id", "name", "slug", "updated_at"];
const DEFAULT_SORT: ListSort<MappingSort> = { field: "name", order: "asc" };
const FILTERS = { search: "text", needs_attention: "flag" } as const;

function columns(t: TFunction<"mappings">): Column<Mapping, MappingSort>[] {
  return [
    {
      id: "name",
      header: t("columns.name"),
      primary: true,
      sort: { field: "name" },
      render: (mapping) => (
        <Stack gap={0}>
          <span>{mapping.name}</span>
          <Text span={true} size="sm" c="dimmed" ff="monospace">
            {mapping.slug}
          </Text>
        </Stack>
      ),
    },
    {
      id: "entries",
      header: t("columns.entries"),
      render: (mapping) => mapping.entry_count,
    },
    {
      id: "boxes",
      header: t("columns.boxes"),
      render: (mapping) => boxesText(t, mapping),
    },
    {
      id: "playback",
      header: t("columns.playback"),
      render: (mapping) => playbackText(t, mapping),
    },
    {
      id: "health",
      header: t("columns.health"),
      render: (mapping) => <HealthBadges mapping={mapping} />,
    },
    {
      id: "updated",
      header: t("columns.updated"),
      sort: { field: "updated_at", firstOrder: "desc" },
      render: (mapping) => <Timestamp value={mapping.updated_at} />,
    },
  ];
}

/**
 * Keeps its own text and writes it to the URL after a pause, since the URL
 * value is trimmed. A URL change from elsewhere, like Back, replaces the text.
 */
function SearchBox({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string | undefined) => void;
}) {
  const { t } = useTranslation("mappings");
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value !== text.trim()) setText(value);
  }
  const write = useDebouncedCallback(
    (next: string) => onChange(next.trim() || undefined),
    SEARCH_DEBOUNCE_MS,
  );
  const clear = () => {
    write.cancel();
    setText("");
    onChange(undefined);
  };
  return (
    <TextInput
      aria-label={t("search.label")}
      placeholder={t("search.placeholder")}
      leftSection={<IconSearch size={16} />}
      rightSection={
        text === "" ? null : (
          <CloseButton aria-label={t("search.clear")} onClick={clear} />
        )
      }
      value={text}
      onChange={(event) => {
        setText(event.currentTarget.value);
        write(event.currentTarget.value);
      }}
      style={{ flex: 1, minWidth: 200 }}
    />
  );
}

export function MappingsPage() {
  const { t } = useTranslation("mappings");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const location = useLocation();
  const navigate = useNavigate();
  const [adding, { open: openAdd, close: closeAdd }] = useDisclosure(false);
  const list = useListParams({
    sorts: SORTS,
    defaultSort: DEFAULT_SORT.field,
    defaultOrder: DEFAULT_SORT.order,
    filters: FILTERS,
    pageSize: MAPPINGS_PAGE_SIZE,
  });
  const mappings = useMappings(list.query);
  const filtered =
    list.filters.search !== undefined || list.filters.needs_attention === true;

  const { search } = location;
  const state: unknown = location.state;
  const openId = openMappingFrom(state);
  // A ref, so a close right after the editor reports clean isn't stale.
  const dirty = useRef(false);
  const onDirtyChange = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);
  const leaveEditor = useCallback(async () => {
    if (dirty.current && !(await confirmDiscard())) return false;
    dirty.current = false;
    return true;
  }, []);
  const openMapping = (id: number) => {
    if (id === openId) return;
    void leaveEditor().then((ok) => {
      if (ok) {
        void navigate(
          { search },
          { replace: true, state: openMappingState(id) },
        );
      }
    });
  };
  const closeMapping = useCallback(() => {
    void leaveEditor().then((ok) => {
      if (ok) void navigate({ search }, { replace: true, state: null });
    });
  }, [leaveEditor, navigate, search]);

  const data = mappings.isPlaceholderData ? undefined : mappings.data;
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
  if (mappings.isPending) {
    body = (
      <Center p="xl">
        <Loader aria-label={tCommon("loading")} />
      </Center>
    );
  } else if (mappings.isError) {
    body = (
      <Stack align="center" p="xl">
        <Text>{errorText(tErrors, mappings.error)}</Text>
        <Button onClick={() => void mappings.refetch()}>
          {tCommon("retry")}
        </Button>
      </Stack>
    );
  } else {
    const { items, total, limit } = mappings.data;
    body = (
      <>
        <ResponsiveList
          rows={items}
          rowKey={(mapping) => mapping.id}
          rowHref={(mapping) => `/mappings/${mapping.id}`}
          onRowClick={(mapping) => openMapping(mapping.id)}
          columns={columns(t)}
          empty={
            <Text c="dimmed">{filtered ? t("noMatches") : t("empty")}</Text>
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
        <Button leftSection={<IconPlus size={18} />} onClick={openAdd}>
          {t("add.open")}
        </Button>
      </Group>
      <Group align="flex-start">
        <SearchBox
          value={list.filters.search ?? ""}
          onChange={(value) => list.setFilter("search", value)}
        />
        <Switch
          label={t("needsAttention.label")}
          description={t("needsAttention.hint")}
          checked={list.filters.needs_attention === true}
          onChange={(event) =>
            list.setFilter(
              "needs_attention",
              event.currentTarget.checked ? true : undefined,
            )
          }
          style={{ maxWidth: 360 }}
        />
      </Group>
      {body}
      <AddMappingModal
        opened={adding}
        onClose={closeAdd}
        onCreated={openMapping}
      />
      <MappingPanel
        mappingId={openId}
        onClose={closeMapping}
        onDirtyChange={onDirtyChange}
      />
    </Stack>
  );
}
