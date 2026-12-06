type SortValue = string | number | null;

function compare(a: SortValue, b: SortValue): number {
  if (a === b) return 0;
  if (a === null || b === null) return 0;
  return a < b ? -1 : 1;
}

/**
 * Sorts like the server's `apply_sort`: by the chosen key with nulls last in
 * either direction, then by id in the same direction. Unknown fields sort by id.
 */
export function sortRows<Row extends { id: string | number }>(
  rows: readonly Row[],
  query: URLSearchParams,
  keys: Record<string, (row: Row) => SortValue>,
): Row[] {
  const key = keys[query.get("sort") ?? ""];
  const sign = query.get("order") === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    if (key) {
      const va = key(a);
      const vb = key(b);
      if (va === null && vb !== null) return 1;
      if (vb === null && va !== null) return -1;
      const byKey = compare(va, vb);
      if (byKey !== 0) return sign * byKey;
    }
    return sign * compare(a.id, b.id);
  });
}
