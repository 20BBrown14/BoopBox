import { useLocation, useSearchParams } from "react-router";
import type { components } from "../api/schema";

export type SortOrder = components["schemas"]["SortOrder"];

/**
 * `text` is trimmed, and empty means unset. `choice` is read the same way but
 * pushes history like `flag`; the screen checks the value. `flag` is `true`
 * or `false`.
 */
export type FilterKind = "text" | "choice" | "flag";

type FilterValue<K extends FilterKind> = K extends "flag" ? boolean : string;

export type FilterValues<F extends Record<string, FilterKind>> = {
  [N in keyof F]?: FilterValue<F[N]>;
};

export interface ListParamsOptions<
  S extends string,
  F extends Record<string, FilterKind>,
> {
  sorts: readonly S[];
  defaultSort: S;
  defaultOrder?: SortOrder;
  filters?: F;
  pageSize?: number;
}

export interface ListParams<
  S extends string,
  F extends Record<string, FilterKind>,
> {
  page: number;
  sort: S;
  order: SortOrder;
  filters: FilterValues<F>;
  /** For `api.GET`; unset filters are left out. */
  query: {
    limit: number;
    offset: number;
    sort: S;
    order: SortOrder;
  } & FilterValues<F>;
  setPage: (page: number) => void;
  setSort: (sort: S, order: SortOrder) => void;
  setFilter: <N extends keyof F & string>(
    name: N,
    value: FilterValue<F[N]> | undefined,
  ) => void;
  /** The search string (with its `?`) for another page of the same list. */
  pageSearch: (page: number) => string;
}

export const DEFAULT_PAGE_SIZE = 50;
/** How long a search box waits for typing to pause before it searches. */
export const SEARCH_DEBOUNCE_MS = 300;

const ORDERS: readonly SortOrder[] = ["asc", "desc"];

/** Anything but a whole number from 1 up is page 1. */
function pageFrom(raw: string | null): number {
  const page = Number(raw);
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

function oneOf<T extends string>(
  raw: string | null,
  allowed: readonly T[],
  fallback: T,
): T {
  return allowed.find((value) => value === raw) ?? fallback;
}

function filterFrom(
  kind: FilterKind,
  raw: string | null,
): string | boolean | undefined {
  if (raw === null) return undefined;
  if (kind === "flag") {
    if (raw === "true") return true;
    if (raw === "false") return false;
    return undefined;
  }
  const text = raw.trim();
  return text === "" ? undefined : text;
}

function setOrDelete(
  params: URLSearchParams,
  name: string,
  value: string | undefined,
) {
  if (value === undefined) params.delete(name);
  else params.set(name, value);
}

/**
 * A list screen's page, sort, order and filters, kept in the URL. Values that
 * equal their default are left out of it. Changing the sort or a filter goes
 * back to page 1. Text filters replace the history entry so typing doesn't
 * fill it; everything else pushes one.
 */
export function useListParams<
  S extends string,
  const F extends Record<string, FilterKind> = Record<never, FilterKind>,
>({
  sorts,
  defaultSort,
  defaultOrder = "asc",
  filters: filterKinds,
  pageSize = DEFAULT_PAGE_SIZE,
}: ListParamsOptions<S, F>): ListParams<S, F> {
  const [params, setParams] = useSearchParams();
  const state: unknown = useLocation().state;
  const kinds = Object.entries<FilterKind>(filterKinds ?? {});

  const page = pageFrom(params.get("page"));
  const sort = oneOf(params.get("sort"), sorts, defaultSort);
  const order = oneOf(params.get("order"), ORDERS, defaultOrder);
  const filters: Record<string, string | boolean> = {};
  for (const [name, kind] of kinds) {
    const value = filterFrom(kind, params.get(name));
    if (value !== undefined) filters[name] = value;
  }

  const withPage = (from: URLSearchParams, next: number) => {
    const out = new URLSearchParams(from);
    setOrDelete(out, "page", next === 1 ? undefined : String(next));
    return out;
  };
  const go = (next: URLSearchParams, replace = false) =>
    setParams(next, { state, replace });

  return {
    page,
    sort,
    order,
    filters: filters as FilterValues<F>,
    query: {
      limit: pageSize,
      offset: (page - 1) * pageSize,
      sort,
      order,
      ...(filters as FilterValues<F>),
    },
    setPage: (next) => go(withPage(params, next)),
    setSort: (nextSort, nextOrder) => {
      const next = withPage(params, 1);
      setOrDelete(
        next,
        "sort",
        nextSort === defaultSort ? undefined : nextSort,
      );
      setOrDelete(
        next,
        "order",
        nextOrder === defaultOrder ? undefined : nextOrder,
      );
      go(next);
    },
    setFilter: (name, value) => {
      const kind = filterKinds?.[name];
      const next = withPage(params, 1);
      const text =
        value === undefined ? undefined : String(value).trim() || undefined;
      setOrDelete(next, name, text);
      go(next, kind === "text");
    },
    pageSearch: (next) => {
      const search = withPage(params, next).toString();
      return search === "" ? "" : `?${search}`;
    },
  };
}
