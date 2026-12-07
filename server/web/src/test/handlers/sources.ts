import { http, HttpResponse } from "msw";
import type { components } from "../../api/schema";
import { sortRows } from "./sort";

type Source = components["schemas"]["SourceOut"];
type SourcePage = components["schemas"]["SourcePage"];
type SourceCreate = components["schemas"]["SourceCreate"];
type SourceUpdate = components["schemas"]["SourceUpdate"];
type SourceType = components["schemas"]["SourceTypeOut"];
type CheckOut = components["schemas"]["CheckOut"];
type Seed = components["schemas"]["SeedOut"];

/** A seed that has just started. */
export function seedFixture(overrides: Partial<Seed> = {}): Seed {
  return {
    state: "running",
    started_at: "2026-01-01T00:00:00.000Z",
    finished_at: null,
    items_done: 0,
    items_total: null,
    retry_at: null,
    error: null,
    ...overrides,
  };
}

interface ErrorBody {
  code: string;
  message: string;
  field?: string;
}

type IdParams = { id: string };

const DEFAULT_LIMIT = 50;

export const JELLYFIN_TYPE: SourceType = {
  name: "jellyfin",
  secret_required: true,
  settings: [{ key: "user_id", required: true, max_length: 64 }],
};

export function sourceFixture(overrides: Partial<Source> = {}): Source {
  return {
    id: 1,
    type: "jellyfin",
    name: "Home",
    base_url: "http://jellyfin.local:8096",
    settings: {},
    enabled: true,
    secret_set: true,
    entry_count: 0,
    seed: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

export interface SourcesStore {
  sources: Source[];
  /** Plaintext credentials by source id, so tests can see what was sent. */
  secrets: Record<number, string>;
  nextId: number;
  checkResult: CheckOut;
}

export function createSourcesStore(sources: Source[] = []): SourcesStore {
  return {
    sources: sources.map((source) => ({ ...source })),
    secrets: {},
    nextId: Math.max(0, ...sources.map((source) => source.id)) + 1,
    checkResult: { ok: true, code: null },
  };
}

function error(status: number, code: string, message: string, field?: string) {
  return HttpResponse.json<ErrorBody>(
    { code, message, ...(field === undefined ? {} : { field }) },
    { status },
  );
}

const notFound = () => error(404, "not_found", "not found");

/** Lowercase and no trailing slash: enough of the server's rules for tests. */
function normalize(raw: string): string {
  return raw.trim().toLowerCase().replace(/\/+$/, "");
}

/** Install with `server.use(...sourcesHandlers(store))`. */
export function sourcesHandlers(store: SourcesStore = createSourcesStore()) {
  const find = (id: string) =>
    store.sources.find((source) => source.id === Number(id));
  const clash = (
    name: string | undefined,
    url: string | undefined,
    type: string,
    except?: Source,
  ) => {
    const others = store.sources.filter((source) => source !== except);
    if (
      name !== undefined &&
      others.some((s) => s.name.toLowerCase() === name.toLowerCase())
    ) {
      return error(409, "conflict", "name is taken", "name");
    }
    if (
      url !== undefined &&
      others.some((s) => s.type === type && s.base_url === url)
    ) {
      return error(409, "conflict", "url is taken", "base_url");
    }
    return null;
  };

  return [
    http.get<never, never, SourceType[]>("*/api/source-types", () =>
      HttpResponse.json([JELLYFIN_TYPE]),
    ),

    http.get<never, never, SourcePage>("*/api/sources", ({ request }) => {
      const query = new URL(request.url).searchParams;
      const limit = Number(query.get("limit") ?? DEFAULT_LIMIT);
      const offset = Number(query.get("offset") ?? 0);
      const sorted = sortRows(store.sources, query, {
        name: (source) => source.name.toLowerCase(),
      });
      return HttpResponse.json({
        items: sorted.slice(offset, offset + limit),
        total: sorted.length,
        limit,
        offset,
      });
    }),

    http.post<never, SourceCreate, Source | ErrorBody>(
      "*/api/sources",
      async ({ request }) => {
        const body = await request.json();
        if (!body.secret) {
          return error(422, "invalid_request", "is required", "secret");
        }
        const base_url = normalize(body.base_url);
        const conflict = clash(body.name, base_url, body.type);
        if (conflict) return conflict;
        const now = new Date().toISOString();
        const source = sourceFixture({
          id: store.nextId++,
          type: body.type,
          name: body.name,
          base_url,
          settings: body.settings ?? {},
          created_at: now,
          updated_at: now,
        });
        store.sources.push(source);
        store.secrets[source.id] = body.secret;
        return HttpResponse.json(source, { status: 201 });
      },
    ),

    http.get<IdParams, never, Source | ErrorBody>(
      "*/api/sources/:id",
      ({ params }) => {
        const source = find(params.id);
        return source ? HttpResponse.json(source) : notFound();
      },
    ),

    http.patch<IdParams, SourceUpdate, Source | ErrorBody>(
      "*/api/sources/:id",
      async ({ params, request }) => {
        const source = find(params.id);
        if (!source) return notFound();
        const body = await request.json();
        const base_url =
          body.base_url === undefined ? undefined : normalize(body.base_url);
        if (base_url !== undefined && base_url !== source.base_url) {
          if (!body.secret) {
            return error(
              422,
              "invalid_request",
              "is required when the URL changes",
              "secret",
            );
          }
        }
        const conflict = clash(body.name, base_url, source.type, source);
        if (conflict) return conflict;
        if (body.name !== undefined) source.name = body.name;
        if (base_url !== undefined) source.base_url = base_url;
        if (body.settings !== undefined) source.settings = body.settings;
        if (body.enabled !== undefined) source.enabled = body.enabled;
        if (body.secret) {
          store.secrets[source.id] = body.secret;
          source.secret_set = true;
        }
        source.updated_at = new Date().toISOString();
        return HttpResponse.json(source);
      },
    ),

    http.put<IdParams, { secret: string }, ErrorBody>(
      "*/api/sources/:id/secret",
      async ({ params, request }) => {
        const source = find(params.id);
        if (!source) return notFound();
        const { secret } = await request.json();
        store.secrets[source.id] = secret;
        source.secret_set = true;
        return new HttpResponse(null, { status: 204 });
      },
    ),

    http.post<IdParams, never, CheckOut | ErrorBody>(
      "*/api/sources/:id/check",
      ({ params }) =>
        find(params.id) ? HttpResponse.json(store.checkResult) : notFound(),
    ),

    http.post<IdParams, never, Source | ErrorBody>(
      "*/api/sources/:id/seed",
      ({ params }) => {
        const source = find(params.id);
        if (!source) return notFound();
        if (!source.enabled) {
          return error(409, "conflict", "the source is disabled");
        }
        source.seed = seedFixture({ started_at: new Date().toISOString() });
        return HttpResponse.json(source, { status: 202 });
      },
    ),

    http.delete<IdParams, never, ErrorBody>(
      "*/api/sources/:id",
      ({ params }) => {
        const source = find(params.id);
        if (!source) return notFound();
        store.sources = store.sources.filter((other) => other !== source);
        delete store.secrets[source.id];
        return new HttpResponse(null, { status: 204 });
      },
    ),
  ];
}
