import { http, HttpResponse } from "msw";
import type { components } from "../../api/schema";
import { sortRows } from "./sort";

type Mapping = components["schemas"]["MappingOut"];
type MappingDetail = components["schemas"]["MappingDetail"];
type MappingPage = components["schemas"]["MappingPage"];
type MappingCreate = components["schemas"]["MappingCreate"];
type MappingSave = components["schemas"]["MappingSave"];
type WriteTagIn = components["schemas"]["WriteTagIn"];

interface ErrorBody {
  code: string;
  message: string;
  field?: string;
}

type IdParams = { id: string };

const DEFAULT_LIMIT = 50;

export function mappingFixture(
  overrides: Partial<MappingDetail> = {},
): MappingDetail {
  return {
    id: 1,
    slug: "zelda",
    name: "Zelda",
    all_devices: true,
    device_count: 0,
    play_order: "random",
    play_type: "one",
    entry_count: 1,
    missing_count: 0,
    unusable_count: 0,
    updated_at: "2026-01-01T00:00:00.000Z",
    created_at: "2026-01-01T00:00:00.000Z",
    device_ids: [],
    entries: [],
    ...overrides,
  };
}

export interface MappingsStore {
  mappings: MappingDetail[];
  nextId: number;
  /** Device ids a save accepts; anything else is `device_ids.<i>`. */
  knownDevices: string[];
  /** What a check finds per item; items not listed are found. */
  checkResults: Record<string, "ok" | "missing">;
  /** Source names for entries a save adds. */
  sourceNames: Record<number, string>;
  nextEntryId: number;
  /** Write-tag commands sent, in order. */
  writes: { mapping_id: number; device_id: string }[];
}

export function createMappingsStore(
  mappings: MappingDetail[] = [],
  knownDevices: string[] = [],
): MappingsStore {
  return {
    mappings: mappings.map((mapping) => ({ ...mapping })),
    nextId: Math.max(0, ...mappings.map((mapping) => mapping.id)) + 1,
    knownDevices,
    checkResults: {},
    sourceNames: {},
    writes: [],
    nextEntryId:
      Math.max(
        0,
        ...mappings.flatMap((mapping) => mapping.entries.map((e) => e.id)),
      ) + 1,
  };
}

function error(status: number, code: string, message: string, field?: string) {
  return HttpResponse.json<ErrorBody>(
    { code, message, ...(field === undefined ? {} : { field }) },
    { status },
  );
}

function summary(detail: MappingDetail): Mapping {
  const {
    device_ids: _devices,
    entries: _entries,
    created_at: _created,
    ...rest
  } = detail;
  return rest;
}

function needsAttention(mapping: Mapping): boolean {
  return (
    mapping.entry_count === 0 ||
    mapping.missing_count > 0 ||
    mapping.unusable_count > 0
  );
}

/** Enough of the server's proposal for tests: lowercase, dashes, `mapping`. */
function propose(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "mapping";
}

/** Install with `server.use(...mappingsHandlers(store))`. */
export function mappingsHandlers(store: MappingsStore = createMappingsStore()) {
  const find = (id: string) =>
    store.mappings.find((mapping) => mapping.id === Number(id));
  const taken = (slug: string) =>
    store.mappings.some((mapping) => mapping.slug === slug);

  return [
    http.get<never, never, MappingPage>("*/api/mappings", ({ request }) => {
      const query = new URL(request.url).searchParams;
      const limit = Number(query.get("limit") ?? DEFAULT_LIMIT);
      const offset = Number(query.get("offset") ?? 0);
      const search = query.get("search")?.trim().toLowerCase() ?? "";
      const rows = store.mappings
        .map(summary)
        .filter(
          (m) =>
            search === "" ||
            m.name.toLowerCase().includes(search) ||
            m.slug.includes(search),
        )
        .filter(
          (m) => query.get("needs_attention") !== "true" || needsAttention(m),
        );
      const sorted = sortRows(rows, query, {
        name: (m) => m.name.toLowerCase(),
        slug: (m) => m.slug,
        updated_at: (m) => m.updated_at,
      });
      return HttpResponse.json({
        items: sorted.slice(offset, offset + limit),
        total: sorted.length,
        limit,
        offset,
      });
    }),

    http.post<never, MappingCreate, MappingDetail | ErrorBody>(
      "*/api/mappings",
      async ({ request }) => {
        const body = await request.json();
        let slug = body.slug ?? "";
        if (slug !== "" && taken(slug)) {
          return error(409, "conflict", "is taken", "slug");
        }
        if (slug === "") {
          slug = propose(body.name);
          if (taken(slug)) slug = `${slug}-abc123`;
        }
        const now = new Date().toISOString();
        const mapping = mappingFixture({
          id: store.nextId++,
          name: body.name,
          slug,
          entry_count: 0,
          created_at: now,
          updated_at: now,
        });
        store.mappings.push(mapping);
        return HttpResponse.json(mapping, { status: 201 });
      },
    ),

    http.get<IdParams, never, MappingDetail | ErrorBody>(
      "*/api/mappings/:id",
      ({ params }) => {
        const mapping = find(params.id);
        return mapping
          ? HttpResponse.json(mapping)
          : error(404, "not_found", "not found");
      },
    ),

    http.put<IdParams, MappingSave, MappingDetail | ErrorBody>(
      "*/api/mappings/:id",
      async ({ params, request }) => {
        const mapping = find(params.id);
        if (!mapping) return error(404, "not_found", "not found");
        const body = await request.json();
        if (body.expected_updated_at !== mapping.updated_at) {
          return error(409, "conflict", "the mapping changed");
        }
        const unknown = body.device_ids.findIndex(
          (id) => !store.knownDevices.includes(id),
        );
        if (unknown >= 0) {
          return error(
            422,
            "invalid_request",
            "is not a box",
            `device_ids.${unknown}`,
          );
        }
        const kept = body.entries.map((sent) => {
          if (sent.id === null || sent.id === undefined) {
            return {
              id: store.nextEntryId++,
              source_id: sent.source_id ?? 0,
              source_name: store.sourceNames[sent.source_id ?? 0] ?? null,
              source_usable: true,
              item: sent.item,
              kind: sent.kind,
              title: sent.title ?? null,
              status: "unknown" as const,
              status_checked_at: null,
            };
          }
          const entry = mapping.entries.find((e) => e.id === sent.id);
          if (!entry) throw new Error("the mock only keeps its own entries");
          const changed = entry.item !== sent.item || entry.kind !== sent.kind;
          return {
            ...entry,
            item: sent.item,
            kind: sent.kind,
            title: sent.title ?? null,
            ...(changed
              ? { status: "unknown" as const, status_checked_at: null }
              : {}),
          };
        });
        Object.assign(mapping, {
          name: body.name,
          play_order: body.play_order,
          play_type: body.play_type,
          all_devices: body.all_devices,
          device_ids: [...new Set(body.device_ids)].sort(),
          device_count: new Set(body.device_ids).size,
          entries: kept,
          entry_count: kept.length,
          updated_at: new Date().toISOString(),
        });
        return HttpResponse.json(mapping);
      },
    ),

    http.post<IdParams, never, MappingDetail | ErrorBody>(
      "*/api/mappings/:id/check",
      ({ params }) => {
        const mapping = find(params.id);
        if (!mapping) return error(404, "not_found", "not found");
        const now = new Date().toISOString();
        mapping.entries = mapping.entries.map((entry) =>
          entry.source_usable
            ? {
                ...entry,
                status: store.checkResults[entry.item] ?? "ok",
                status_checked_at: now,
              }
            : entry,
        );
        mapping.missing_count = mapping.entries.filter(
          (entry) => entry.status === "missing",
        ).length;
        return HttpResponse.json(mapping);
      },
    ),

    http.post<IdParams, WriteTagIn, ErrorBody | null>(
      "*/api/mappings/:id/write-tag",
      async ({ params, request }) => {
        const mapping = find(params.id);
        if (!mapping) return error(404, "not_found", "not found");
        const body = await request.json();
        store.writes.push({
          mapping_id: mapping.id,
          device_id: body.device_id,
        });
        return new HttpResponse(null, { status: 202 });
      },
    ),

    http.delete<IdParams, never, ErrorBody | null>(
      "*/api/mappings/:id",
      ({ params }) => {
        const mapping = find(params.id);
        if (!mapping) return error(404, "not_found", "not found");
        store.mappings = store.mappings.filter((m) => m !== mapping);
        return new HttpResponse(null, { status: 204 });
      },
    ),
  ];
}
