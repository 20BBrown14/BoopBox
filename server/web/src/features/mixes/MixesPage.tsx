import {
  Badge,
  Button,
  Center,
  CloseButton,
  Group,
  Loader,
  Pagination,
  SegmentedControl,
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
import type { MixListQuery } from "../../api/queryKeys";
import { confirmDiscard } from "../../components/confirmDiscard";
import {
  type Column,
  type ListSort,
  ResponsiveList,
} from "../../components/ResponsiveList";
import { Timestamp } from "../../components/Timestamp";
import { SEARCH_DEBOUNCE_MS, useListParams } from "../../lib/listParams";
import { useMe } from "../auth/api";
import { useCan } from "../auth/can";
import { AddMixModal } from "./AddMixModal";
import { type Mix, type MixSort, useMixes } from "./api";
import { HealthBadges } from "./HealthBadges";
import { MixRowCopy } from "./MixCopyButton";
import { MixPanel } from "./MixPanel";
import { boxesText, playbackText } from "./mixText";
import { openMixFrom, openMixState } from "./openMix";

export const MIXES_PAGE_SIZE = 50;

type Show = NonNullable<MixListQuery["show"]>;

const SORTS: readonly MixSort[] = ["id", "name", "slug", "updated_at", "owner"];
const DEFAULT_SORT: ListSort<MixSort> = { field: "name", order: "asc" };
const FILTERS = {
  search: "text",
  needs_attention: "flag",
  show: "choice",
} as const;

function columns(t: TFunction<"mixes">, show: Show): Column<Mix, MixSort>[] {
  return [
    {
      id: "name",
      header: t("columns.name"),
      primary: true,
      sort: { field: "name" },
      render: (mix) => (
        <Stack gap={0}>
          <Group gap="xs" wrap="nowrap">
            <span>{mix.name}</span>
            {mix.public && show !== "shared" && (
              <Badge size="sm" variant="light">
                {t("public")}
              </Badge>
            )}
          </Group>
          <Text span={true} size="sm" c="dimmed" ff="monospace">
            {mix.slug}
          </Text>
        </Stack>
      ),
    },
    ...(show === "mine"
      ? []
      : [
          {
            id: "owner",
            header: t("columns.owner"),
            sort: { field: "owner" as const },
            render: (mix: Mix) => mix.owner.display_name,
          },
        ]),
    {
      id: "entries",
      header: t("columns.entries"),
      render: (mix) => mix.entry_count,
    },
    {
      id: "boxes",
      header: t("columns.boxes"),
      render: (mix) => boxesText(t, mix),
    },
    {
      id: "playback",
      header: t("columns.playback"),
      render: (mix) => playbackText(t, mix),
    },
    {
      id: "health",
      header: t("columns.health"),
      render: (mix) => <HealthBadges mix={mix} />,
    },
    {
      id: "updated",
      header: t("columns.updated"),
      sort: { field: "updated_at", firstOrder: "desc" },
      render: (mix) => <Timestamp value={mix.updated_at} />,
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
  const { t } = useTranslation("mixes");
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

export function MixesPage() {
  const { t } = useTranslation("mixes");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const location = useLocation();
  const navigate = useNavigate();
  const can = useCan();
  const { data: me } = useMe();
  const canEdit = can("mixes.edit");
  const [adding, { open: openAdd, close: closeAdd }] = useDisclosure(false);
  const list = useListParams({
    sorts: SORTS,
    defaultSort: DEFAULT_SORT.field,
    defaultOrder: DEFAULT_SORT.order,
    filters: FILTERS,
    pageSize: MIXES_PAGE_SIZE,
  });
  const views: Show[] = me?.is_owner
    ? ["mine", "shared", "all"]
    : ["mine", "shared"];
  const defaultShow: Show = canEdit ? "mine" : "shared";
  const show = views.find((view) => view === list.filters.show) ?? defaultShow;
  const mixes = useMixes({ ...list.query, show });
  const filtered =
    list.filters.search !== undefined || list.filters.needs_attention === true;
  const emptyText = filtered
    ? t("noMatches")
    : {
        mine: canEdit ? t("empty") : t("emptyMineReadOnly"),
        shared: t("emptyShared"),
        all: t("emptyAll"),
      }[show];

  const { search } = location;
  const state: unknown = location.state;
  const openId = openMixFrom(state);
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
  const openMix = (id: number) => {
    if (id === openId) return;
    void leaveEditor().then((ok) => {
      if (ok) {
        void navigate({ search }, { replace: true, state: openMixState(id) });
      }
    });
  };
  const closeMix = useCallback(() => {
    void leaveEditor().then((ok) => {
      if (ok) void navigate({ search }, { replace: true, state: null });
    });
  }, [leaveEditor, navigate, search]);
  // The copy just made, so its drawer focuses Write to tag.
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const openCopy = (id: number) => {
    setCopiedId(id);
    openMix(id);
  };

  const data = mixes.isPlaceholderData ? undefined : mixes.data;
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
  if (mixes.isPending) {
    body = (
      <Center p="xl">
        <Loader aria-label={tCommon("loading")} />
      </Center>
    );
  } else if (mixes.isError) {
    body = (
      <Stack align="center" p="xl">
        <Text>{errorText(tErrors, mixes.error)}</Text>
        <Button onClick={() => void mixes.refetch()}>{tCommon("retry")}</Button>
      </Stack>
    );
  } else {
    const { items, total, limit } = mixes.data;
    body = (
      <>
        <ResponsiveList
          rows={items}
          rowKey={(mix) => mix.id}
          rowHref={(mix) => `/mixes/${mix.id}`}
          onRowClick={(mix) => openMix(mix.id)}
          rowActions={
            canEdit
              ? (mix) => <MixRowCopy mix={mix} onCopied={openCopy} />
              : undefined
          }
          columns={columns(t, show)}
          empty={<Text c="dimmed">{emptyText}</Text>}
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
        {canEdit && (
          <Button leftSection={<IconPlus size={18} />} onClick={openAdd}>
            {t("add.open")}
          </Button>
        )}
      </Group>
      <SegmentedControl
        aria-label={t("show.label")}
        data={views.map((view) => ({ value: view, label: t(`show.${view}`) }))}
        value={show}
        onChange={(value) =>
          list.setFilter("show", value === defaultShow ? undefined : value)
        }
        style={{ alignSelf: "flex-start" }}
      />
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
      <AddMixModal opened={adding} onClose={closeAdd} onCreated={openMix} />
      <MixPanel
        mixId={openId}
        onClose={closeMix}
        onDirtyChange={onDirtyChange}
        onCopied={openCopy}
        copiedId={copiedId}
      />
    </Stack>
  );
}
