import {
  ActionIcon,
  Card,
  Group,
  Select,
  Stack,
  Table,
  Text,
  UnstyledButton,
  useMantineTheme,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import {
  IconArrowDown,
  IconArrowUp,
  IconSelector,
  IconSortAscending,
  IconSortDescending,
} from "@tabler/icons-react";
import type { Key, MouseEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { SortOrder } from "../lib/listParams";
import classes from "./ResponsiveList.module.css";

export interface ListSort<S extends string = string> {
  field: S;
  order: SortOrder;
}

export interface Column<Row, S extends string = string> {
  id: string;
  header: string;
  render: (row: Row) => ReactNode;
  /** The card title on phones, and the cell that holds the row link. */
  primary?: boolean;
  /** The API sort field for this column. `firstOrder` defaults to `asc`. */
  sort?: { field: S; firstOrder?: SortOrder };
}

interface ResponsiveListProps<Row, S extends string> {
  rows: readonly Row[];
  rowKey: (row: Row) => Key;
  columns: readonly Column<Row, S>[];
  /**
   * Makes each row or card a real link. Columns then mustn't render their own
   * links or buttons, which would sit under the row link.
   */
  rowHref?: (row: Row) => string;
  /**
   * With `rowHref`, a plain click calls this instead of following the link.
   * Modified and middle clicks still follow it, so a row opens in a new tab.
   */
  onRowClick?: (row: Row) => void;
  /**
   * Buttons for a row, kept out of the row link: a last column in the table,
   * the foot of the card on small screens.
   */
  rowActions?: (row: Row) => ReactNode;
  empty: ReactNode;
  /** With `defaultSort` and `onSortChange`, makes the `sort` columns sortable. */
  sort?: ListSort<S>;
  defaultSort?: ListSort<S>;
  onSortChange?: (sort: ListSort<S>) => void;
}

function isPlainClick(event: MouseEvent) {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

const flip = (order: SortOrder): SortOrder =>
  order === "asc" ? "desc" : "asc";

/** First order, then the other one, then back to the default. */
function nextSort<S extends string>(
  sortBy: { field: S; firstOrder?: SortOrder },
  current: ListSort<S>,
  fallback: ListSort<S>,
): ListSort<S> {
  const first = sortBy.firstOrder ?? "asc";
  if (current.field !== sortBy.field)
    return { field: sortBy.field, order: first };
  if (current.order === first)
    return { field: sortBy.field, order: flip(first) };
  return fallback;
}

interface Sorting<S extends string> {
  current: ListSort<S>;
  fallback: ListSort<S>;
  onChange: (sort: ListSort<S>) => void;
}

function SortHeader<S extends string>({
  header,
  sortBy,
  sorting,
}: {
  header: string;
  sortBy: { field: S; firstOrder?: SortOrder };
  sorting: Sorting<S>;
}) {
  const active = sorting.current.field === sortBy.field;
  const Icon = !active
    ? IconSelector
    : sorting.current.order === "asc"
      ? IconArrowUp
      : IconArrowDown;
  return (
    <UnstyledButton
      className={classes.sortHeader}
      onClick={() =>
        sorting.onChange(nextSort(sortBy, sorting.current, sorting.fallback))
      }
    >
      <Group gap={4} wrap="nowrap" component="span">
        <span>{header}</span>
        <Icon
          size={14}
          aria-hidden={true}
          className={active ? undefined : classes.sortIdle}
        />
      </Group>
    </UnstyledButton>
  );
}

function SortControls<Row, S extends string>({
  columns,
  sorting,
}: {
  columns: readonly Column<Row, S>[];
  sorting: Sorting<S>;
}) {
  const { t } = useTranslation();
  const sortable = columns.flatMap((column) =>
    column.sort ? [{ ...column.sort, header: column.header }] : [],
  );
  const { current, fallback, onChange } = sorting;
  const defaultIsColumn = sortable.some((s) => s.field === fallback.field);
  const data = [
    ...(defaultIsColumn
      ? []
      : [{ value: fallback.field, label: t("sort.default") }]),
    ...sortable.map((s) => ({ value: s.field, label: s.header })),
  ];
  const selected = sortable.some((s) => s.field === current.field)
    ? current.field
    : fallback.field;
  const pick = (value: string | null) => {
    const column = sortable.find((s) => s.field === value);
    onChange(
      column
        ? { field: column.field, order: column.firstOrder ?? "asc" }
        : fallback,
    );
  };
  const ascending = current.order === "asc";
  const OrderIcon = ascending ? IconSortAscending : IconSortDescending;

  return (
    <Group gap="xs" align="flex-end" wrap="nowrap">
      <Select
        label={t("sort.by")}
        data={data}
        value={selected}
        onChange={pick}
        allowDeselect={false}
        size="sm"
        flex={1}
      />
      <ActionIcon
        variant="default"
        size="input-sm"
        aria-label={ascending ? t("sort.ascending") : t("sort.descending")}
        onClick={() => onChange({ ...current, order: flip(current.order) })}
      >
        <OrderIcon size={18} aria-hidden={true} />
      </ActionIcon>
    </Group>
  );
}

/** A table from the `sm` breakpoint up, a stack of cards below it. */
export function ResponsiveList<Row, S extends string = string>({
  rows,
  rowKey,
  columns,
  rowHref,
  onRowClick,
  rowActions,
  empty,
  sort,
  defaultSort,
  onSortChange,
}: ResponsiveListProps<Row, S>) {
  const rowClick = (row: Row) =>
    onRowClick &&
    ((event: MouseEvent) => {
      if (!isPlainClick(event)) return;
      event.preventDefault();
      onRowClick(row);
    });
  const theme = useMantineTheme();
  const wide = useMediaQuery(`(min-width: ${theme.breakpoints.sm})`, false, {
    getInitialValueInEffect: false,
  });
  if (rows.length === 0) return <>{empty}</>;

  const primary = columns.find((column) => column.primary) ?? columns[0];
  const sorting: Sorting<S> | undefined =
    sort && defaultSort && onSortChange
      ? { current: sort, fallback: defaultSort, onChange: onSortChange }
      : undefined;

  if (wide) {
    return (
      <Table highlightOnHover={rowHref !== undefined}>
        <Table.Thead>
          <Table.Tr>
            {columns.map((column) => {
              const active = column.sort?.field === sort?.field;
              return (
                <Table.Th
                  key={column.id}
                  aria-sort={
                    sorting && column.sort && active
                      ? sorting.current.order === "asc"
                        ? "ascending"
                        : "descending"
                      : undefined
                  }
                >
                  {sorting && column.sort ? (
                    <SortHeader
                      header={column.header}
                      sortBy={column.sort}
                      sorting={sorting}
                    />
                  ) : (
                    column.header
                  )}
                </Table.Th>
              );
            })}
            {rowActions && <Table.Th />}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((row) => (
            <Table.Tr key={rowKey(row)} className={classes.row}>
              {columns.map((column) => (
                <Table.Td key={column.id}>
                  {rowHref && column === primary ? (
                    <Link
                      to={rowHref(row)}
                      onClick={rowClick(row)}
                      className={classes.rowLink}
                    >
                      {column.render(row)}
                    </Link>
                  ) : (
                    column.render(row)
                  )}
                </Table.Td>
              ))}
              {rowActions && (
                <Table.Td className={classes.actions}>
                  <Group gap={4} justify="flex-end" wrap="nowrap">
                    {rowActions(row)}
                  </Group>
                </Table.Td>
              )}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    );
  }

  const rest = columns.filter((column) => column !== primary);
  return (
    <Stack>
      {sorting && columns.some((column) => column.sort) && (
        <SortControls columns={columns} sorting={sorting} />
      )}
      {rows.map((row) => {
        const body = (
          <>
            <Text fw={500} component="div">
              {primary.render(row)}
            </Text>
            <Stack gap={4} mt="xs">
              {rest.map((column) => (
                <Group key={column.id} justify="space-between" wrap="nowrap">
                  <Text size="sm" c="dimmed">
                    {column.header}
                  </Text>
                  <div>{column.render(row)}</div>
                </Group>
              ))}
            </Stack>
          </>
        );
        if (rowHref && rowActions) {
          return (
            <Card key={rowKey(row)} withBorder={true}>
              <Link
                to={rowHref(row)}
                onClick={rowClick(row)}
                className={classes.cardLink}
              >
                {body}
              </Link>
              <Group gap={4} justify="flex-end" mt="xs">
                {rowActions(row)}
              </Group>
            </Card>
          );
        }
        return rowHref ? (
          <Card
            key={rowKey(row)}
            withBorder={true}
            component={Link}
            to={rowHref(row)}
            onClick={rowClick(row)}
            className={classes.card}
          >
            {body}
          </Card>
        ) : (
          <Card key={rowKey(row)} withBorder={true}>
            {body}
          </Card>
        );
      })}
    </Stack>
  );
}
