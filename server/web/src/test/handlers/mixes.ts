import { http, HttpResponse } from "msw";
import type { components } from "../../api/schema";
import { sortRows } from "./sort";

type Mix = components["schemas"]["MixOut"];
type MixDetail = components["schemas"]["MixDetail"];
type MixPage = components["schemas"]["MixPage"];
type MixCreate = components["schemas"]["MixCreate"];
type MixSave = components["schemas"]["MixSave"];
type WriteTagIn = components["schemas"]["WriteTagIn"];
type MixOwnerIn = components["schemas"]["OwnerIn"];

interface ErrorBody {
  code: string;
  message: string;
  field?: string;
}

type IdParams = { id: string };

const DEFAULT_LIMIT = 50;

export function mixFixture(overrides: Partial<MixDetail> = {}): MixDetail {
  return {
    id: 1,
    slug: "zelda",
    name: "Zelda",
    owner: { id: 1, display_name: "Owner" },
    public: false,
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
    hidden_device_count: 0,
    entries: [],
    can_edit: true,
    ...overrides,
  };
}

export interface MixesStore {
  mixes: MixDetail[];
  nextId: number;
  /** Who `show` is relative to: the signed-in user's id. */
  userId: number;
  /** Display names by user id, for copies and owner changes. */
  people: Record<number, string>;
  /** Ids of the mixes copied, in order. */
  copies: number[];
  /** Device ids a save accepts; anything else is `device_ids.<i>`. */
  knownDevices: string[];
  /** What a check finds per item; items not listed are found. */
  checkResults: Record<string, "ok" | "missing">;
  /** Source names for entries a save adds. */
  sourceNames: Record<number, string>;
  nextEntryId: number;
  /** Write-tag commands sent, in order. */
  writes: { mix_id: number; device_id: string }[];
}

export function createMixesStore(
  mixes: MixDetail[] = [],
  knownDevices: string[] = [],
): MixesStore {
  return {
    mixes: mixes.map((mix) => ({ ...mix })),
    nextId: Math.max(0, ...mixes.map((mix) => mix.id)) + 1,
    userId: 1,
    people: { 1: "Owner", 2: "Kid", 3: "Sam" },
    copies: [],
    knownDevices,
    checkResults: {},
    sourceNames: {},
    writes: [],
    nextEntryId:
      Math.max(0, ...mixes.flatMap((mix) => mix.entries.map((e) => e.id))) + 1,
  };
}

function error(status: number, code: string, message: string, field?: string) {
  return HttpResponse.json<ErrorBody>(
    { code, message, ...(field === undefined ? {} : { field }) },
    { status },
  );
}

function summary(detail: MixDetail): Mix {
  const {
    device_ids: _devices,
    hidden_device_count: _hidden,
    entries: _entries,
    created_at: _created,
    can_edit: _canEdit,
    ...rest
  } = detail;
  return rest;
}

function needsAttention(mix: Mix): boolean {
  return (
    mix.entry_count === 0 || mix.missing_count > 0 || mix.unusable_count > 0
  );
}

/** Enough of the server's proposal for tests: lowercase, dashes, `mix`. */
function propose(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "mix";
}

/** Install with `server.use(...mixesHandlers(store))`. */
export function mixesHandlers(store: MixesStore = createMixesStore()) {
  const find = (id: string) => store.mixes.find((mix) => mix.id === Number(id));
  const taken = (slug: string) => store.mixes.some((mix) => mix.slug === slug);

  return [
    http.get<never, never, MixPage>("*/api/mixes", ({ request }) => {
      const query = new URL(request.url).searchParams;
      const limit = Number(query.get("limit") ?? DEFAULT_LIMIT);
      const offset = Number(query.get("offset") ?? 0);
      const search = query.get("search")?.trim().toLowerCase() ?? "";
      const show = query.get("show") ?? "mine";
      const rows = store.mixes
        .map(summary)
        .filter((m) => {
          const mine = m.owner.id === store.userId;
          if (show === "mine") return mine;
          if (show === "shared") return m.public && !mine;
          return true;
        })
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
        owner: (m) => m.owner.display_name.toLowerCase(),
      });
      return HttpResponse.json({
        items: sorted.slice(offset, offset + limit),
        total: sorted.length,
        limit,
        offset,
      });
    }),

    http.post<never, MixCreate, MixDetail | ErrorBody>(
      "*/api/mixes",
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
        const mix = mixFixture({
          id: store.nextId++,
          name: body.name,
          slug,
          entry_count: 0,
          created_at: now,
          updated_at: now,
        });
        store.mixes.push(mix);
        return HttpResponse.json(mix, { status: 201 });
      },
    ),

    http.get<IdParams, never, MixDetail | ErrorBody>(
      "*/api/mixes/:id",
      ({ params }) => {
        const mix = find(params.id);
        return mix
          ? HttpResponse.json(mix)
          : error(404, "not_found", "not found");
      },
    ),

    http.put<IdParams, MixSave, MixDetail | ErrorBody>(
      "*/api/mixes/:id",
      async ({ params, request }) => {
        const mix = find(params.id);
        if (!mix) return error(404, "not_found", "not found");
        const body = await request.json();
        if (body.expected_updated_at !== mix.updated_at) {
          return error(409, "conflict", "the mix changed");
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
          const entry = mix.entries.find((e) => e.id === sent.id);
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
        Object.assign(mix, {
          name: body.name,
          public: body.public,
          play_order: body.play_order,
          play_type: body.play_type,
          all_devices: body.all_devices,
          device_ids: [...new Set(body.device_ids)].sort(),
          device_count: new Set(body.device_ids).size,
          entries: kept,
          entry_count: kept.length,
          updated_at: new Date().toISOString(),
        });
        return HttpResponse.json(mix);
      },
    ),

    http.post<IdParams, never, MixDetail | ErrorBody>(
      "*/api/mixes/:id/check",
      ({ params }) => {
        const mix = find(params.id);
        if (!mix) return error(404, "not_found", "not found");
        const now = new Date().toISOString();
        mix.entries = mix.entries.map((entry) =>
          entry.source_usable
            ? {
                ...entry,
                status: store.checkResults[entry.item] ?? "ok",
                status_checked_at: now,
              }
            : entry,
        );
        mix.missing_count = mix.entries.filter(
          (entry) => entry.status === "missing",
        ).length;
        return HttpResponse.json(mix);
      },
    ),

    http.post<IdParams, WriteTagIn, ErrorBody | null>(
      "*/api/mixes/:id/write-tag",
      async ({ params, request }) => {
        const mix = find(params.id);
        if (!mix) return error(404, "not_found", "not found");
        const body = await request.json();
        store.writes.push({
          mix_id: mix.id,
          device_id: body.device_id,
        });
        return new HttpResponse(null, { status: 202 });
      },
    ),

    http.delete<IdParams, never, ErrorBody | null>(
      "*/api/mixes/:id",
      ({ params }) => {
        const mix = find(params.id);
        if (!mix) return error(404, "not_found", "not found");
        store.mixes = store.mixes.filter((m) => m !== mix);
        return new HttpResponse(null, { status: 204 });
      },
    ),

    http.post<IdParams, never, MixDetail | ErrorBody>(
      "*/api/mixes/:id/copy",
      ({ params }) => {
        const mix = find(params.id);
        if (!mix) return error(404, "not_found", "not found");
        const own = mix.owner.id === store.userId;
        const name = own ? `${mix.name} copy` : mix.name;
        let slug = propose(name);
        if (taken(slug)) slug = `${slug}-abc123`;
        const now = new Date().toISOString();
        const copy: MixDetail = {
          ...mix,
          id: store.nextId++,
          name,
          slug,
          owner: { id: store.userId, display_name: store.people[store.userId] },
          public: false,
          can_edit: true,
          hidden_device_count: 0,
          entries: mix.entries.map((entry) => ({
            ...entry,
            id: store.nextEntryId++,
          })),
          created_at: now,
          updated_at: now,
        };
        store.mixes.push(copy);
        store.copies.push(mix.id);
        return HttpResponse.json(copy, { status: 201 });
      },
    ),

    http.put<IdParams, MixOwnerIn, MixDetail | ErrorBody>(
      "*/api/mixes/:id/owner",
      async ({ params, request }) => {
        const mix = find(params.id);
        if (!mix) return error(404, "not_found", "not found");
        const { user_id: userId } = await request.json();
        const name = store.people[userId];
        if (name === undefined) {
          return error(
            422,
            "invalid_request",
            "is not an active user",
            "user_id",
          );
        }
        mix.owner = { id: userId, display_name: name };
        mix.updated_at = new Date().toISOString();
        return HttpResponse.json(mix);
      },
    ),
  ];
}
