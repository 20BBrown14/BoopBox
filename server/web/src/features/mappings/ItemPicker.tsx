import {
  Anchor,
  Breadcrumbs,
  Button,
  Center,
  CloseButton,
  Group,
  Loader,
  Modal,
  Select,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Tooltip,
  UnstyledButton,
  useMantineTheme,
} from "@mantine/core";
import { useDebouncedCallback, useMediaQuery } from "@mantine/hooks";
import {
  type Icon,
  IconBooks,
  IconBoxMultiple,
  IconCheck,
  IconChevronRight,
  IconDisc,
  IconFolder,
  IconMicrophone2,
  IconMusic,
  IconPlaylist,
  IconSearch,
} from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SourceItemsQuery } from "../../api/queryKeys";
import { errorText } from "../../api/errorText";
import { SEARCH_DEBOUNCE_MS } from "../../lib/listParams";
import {
  type BrowseNode,
  type NodeType,
  useAllSources,
  useSourceItems,
} from "../sources/api";
import type { DraftEntry, PickedNode } from "./draft";
import classes from "./EntriesSection.module.css";

/** The server's limit on `search`. */
const SEARCH_MAX = 100;

const NODE_ICONS: Record<NodeType, Icon> = {
  library: IconBooks,
  folder: IconFolder,
  artist: IconMicrophone2,
  album: IconDisc,
  playlist: IconPlaylist,
  collection: IconBoxMultiple,
  track: IconMusic,
};

interface PickerSource {
  id: number;
  name: string;
}

interface Crumb {
  id: string;
  title: string;
}

// The source last picked from, for the next time the picker opens. Kept
// until the page reloads.
const remembered: { sourceId: number | null } = { sourceId: null };

/**
 * Adds entries to the draft and stays open, or, with `replacing`, picks the
 * new item for that entry from its own source.
 */
export function ItemPicker({
  opened,
  onClose,
  entries,
  replacing,
  onPick,
}: {
  opened: boolean;
  onClose: () => void;
  entries: readonly DraftEntry[];
  replacing: DraftEntry | null;
  onPick: (node: PickedNode, source: PickerSource) => void;
}) {
  const { t } = useTranslation("mappings");
  const { t: tCommon } = useTranslation();
  const theme = useMantineTheme();
  const wide = useMediaQuery(`(min-width: ${theme.breakpoints.sm})`, true, {
    getInitialValueInEffect: false,
  });
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="lg"
      fullScreen={!wide}
      closeButtonProps={{ "aria-label": tCommon("close") }}
      title={
        replacing
          ? t("picker.replaceTitle", {
              title: replacing.title ?? replacing.item,
            })
          : t("picker.title")
      }
    >
      <PickerBody entries={entries} replacing={replacing} onPick={onPick} />
    </Modal>
  );
}

function PickerBody({
  entries,
  replacing,
  onPick,
}: {
  entries: readonly DraftEntry[];
  replacing: DraftEntry | null;
  onPick: (node: PickedNode, source: PickerSource) => void;
}) {
  const { t } = useTranslation("mappings");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const sources = useAllSources();

  if (replacing) {
    return (
      <Browser
        sources={[
          { id: replacing.source_id, name: replacing.source_name ?? "" },
        ]}
        fixed={true}
        entries={entries}
        onPick={onPick}
      />
    );
  }
  if (sources.isPending) {
    return (
      <Center p="xl">
        <Loader aria-label={tCommon("loading")} />
      </Center>
    );
  }
  if (sources.isError) {
    return (
      <Stack align="center" p="md">
        <Text>{errorText(tErrors, sources.error)}</Text>
        <Button onClick={() => void sources.refetch()}>
          {tCommon("retry")}
        </Button>
      </Stack>
    );
  }
  const enabled = sources.data.items.filter((source) => source.enabled);
  if (enabled.length === 0) return <Text>{t("picker.noSources")}</Text>;
  return (
    <Browser
      sources={enabled}
      fixed={false}
      entries={entries}
      onPick={onPick}
    />
  );
}

function Browser({
  sources,
  fixed,
  entries,
  onPick,
}: {
  sources: readonly PickerSource[];
  fixed: boolean;
  entries: readonly DraftEntry[];
  onPick: (node: PickedNode, source: PickerSource) => void;
}) {
  const { t } = useTranslation("mappings");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const [chosenId, setChosenId] = useState(remembered.sourceId);
  const source = sources.find((s) => s.id === chosenId) ?? sources[0];
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [path, setPath] = useState<Crumb[]>([]);
  const here = useRef<HTMLParagraphElement>(null);
  const moved = useRef(false);

  const writeSearch = useDebouncedCallback(
    (next: string) => setSearch(next.trim()),
    SEARCH_DEBOUNCE_MS,
  );
  const clearSearch = () => {
    writeSearch.cancel();
    setText("");
    setSearch("");
  };
  const goTo = (next: Crumb[]) => {
    moved.current = true;
    clearSearch();
    setPath(next);
  };
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    here.current?.focus();
  }, [path]);

  let query: SourceItemsQuery = {};
  if (search !== "") query = { search };
  else if (path.length > 0) query = { parent: path[path.length - 1].id };
  const items = useSourceItems(source.id, query);
  const nodes = items.data?.pages.flatMap((page) => page.items) ?? [];
  const truncated =
    search !== "" &&
    (items.data?.pages.some((page) => page.truncated) ?? false);
  const added = (node: BrowseNode) =>
    entries.some(
      (entry) => entry.source_id === source.id && entry.item === node.id,
    );

  const crumbs = [{ id: "", title: source.name }, ...path];

  let results;
  if (items.isPending) {
    results = (
      <Center p="md">
        <Loader aria-label={tCommon("loading")} />
      </Center>
    );
  } else if (items.isError && nodes.length === 0) {
    results = (
      <Stack align="center" p="md">
        <Text>{errorText(tErrors, items.error)}</Text>
        <Button onClick={() => void items.refetch()}>{tCommon("retry")}</Button>
      </Stack>
    );
  } else if (nodes.length === 0) {
    results = (
      <Text c="dimmed">
        {search === "" ? t("picker.emptyFolder") : t("picker.noMatches")}
      </Text>
    );
  } else {
    results = (
      <ul className={classes.list} aria-label={t("picker.results")}>
        {nodes.map((node, index) => (
          <NodeRow
            // Pages come from a live library, so an id can repeat.
            key={`${index}:${node.id}`}
            node={node}
            added={added(node)}
            useLabel={fixed}
            onOpen={() => {
              const crumb = { id: node.id, title: node.title };
              // A search spans the source, so its results have no folder.
              goTo(search === "" ? [...path, crumb] : [crumb]);
            }}
            onPick={(picked) => onPick(picked, source)}
          />
        ))}
      </ul>
    );
  }

  return (
    <Stack>
      <Select
        label={t("picker.source")}
        data={sources.map((s) => ({ value: String(s.id), label: s.name }))}
        value={String(source.id)}
        allowDeselect={false}
        disabled={fixed}
        onChange={(value) => {
          if (value === null) return;
          remembered.sourceId = Number(value);
          setChosenId(Number(value));
          setPath([]);
        }}
      />
      <TextInput
        aria-label={t("picker.search")}
        placeholder={t("picker.searchPlaceholder", { source: source.name })}
        leftSection={<IconSearch size={16} />}
        rightSection={
          text === "" ? null : (
            <CloseButton aria-label={t("search.clear")} onClick={clearSearch} />
          )
        }
        maxLength={SEARCH_MAX}
        value={text}
        onChange={(event) => {
          setText(event.currentTarget.value);
          writeSearch(event.currentTarget.value);
        }}
      />
      {search === "" && (
        <nav aria-label={t("picker.location")}>
          <Breadcrumbs separator={<IconChevronRight size={14} />}>
            {crumbs.map((crumb, index) =>
              index === crumbs.length - 1 ? (
                <Text
                  key={index}
                  ref={here}
                  tabIndex={-1}
                  aria-current="location"
                  fw={500}
                >
                  {crumb.title}
                </Text>
              ) : (
                <Anchor
                  key={index}
                  component="button"
                  type="button"
                  onClick={() => goTo(path.slice(0, index))}
                >
                  {crumb.title}
                </Anchor>
              ),
            )}
          </Breadcrumbs>
        </nav>
      )}
      {results}
      {truncated && (
        <Text size="sm" c="dimmed">
          {t("picker.truncated")}
        </Text>
      )}
      {items.isFetchNextPageError && (
        <Text size="sm" c="red">
          {errorText(tErrors, items.error)}
        </Text>
      )}
      {items.hasNextPage && (
        <Group>
          <Button
            variant="default"
            loading={items.isFetchingNextPage}
            onClick={() => void items.fetchNextPage()}
          >
            {t("picker.loadMore")}
          </Button>
        </Group>
      )}
    </Stack>
  );
}

function NodeRow({
  node,
  added,
  useLabel,
  onOpen,
  onPick,
}: {
  node: BrowseNode;
  added: boolean;
  useLabel: boolean;
  onOpen: () => void;
  onPick: (node: PickedNode) => void;
}) {
  const { t } = useTranslation("mappings");
  const NodeIcon = NODE_ICONS[node.type];
  const typeLabel = t(`nodeType.${node.type}`);
  const kind = node.kind;
  const title = (
    <Text truncate="end" span={true}>
      {node.title}
    </Text>
  );
  return (
    <li className={classes.row}>
      <Group justify="space-between" wrap="nowrap" gap="sm">
        <Group gap="sm" wrap="nowrap" className={classes.what}>
          <Tooltip label={typeLabel}>
            <ThemeIcon
              variant="light"
              color="gray"
              role="img"
              aria-label={typeLabel}
            >
              <NodeIcon size={16} />
            </ThemeIcon>
          </Tooltip>
          <Stack gap={0} miw={0}>
            {node.browsable ? (
              <UnstyledButton onClick={onOpen} miw={0}>
                <Group gap={4} wrap="nowrap">
                  {title}
                  <IconChevronRight size={14} aria-hidden={true} />
                </Group>
              </UnstyledButton>
            ) : (
              title
            )}
            {node.subtitle && (
              <Text size="sm" c="dimmed" truncate="end">
                {node.subtitle}
              </Text>
            )}
          </Stack>
        </Group>
        {kind !== null &&
          (added ? (
            // Not `disabled`, so focus stays here after an Add.
            <Button
              size="xs"
              variant="subtle"
              leftSection={<IconCheck size={14} />}
              data-disabled={true}
              aria-disabled={true}
            >
              {t("picker.added")}
            </Button>
          ) : (
            <Button
              size="xs"
              variant="light"
              aria-label={t(useLabel ? "picker.useLabel" : "picker.addLabel", {
                title: node.title,
              })}
              onClick={() => onPick({ ...node, kind })}
            >
              {useLabel ? t("picker.use") : t("picker.add")}
            </Button>
          ))}
      </Group>
    </li>
  );
}
