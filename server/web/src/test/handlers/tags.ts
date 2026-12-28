import { http, HttpResponse } from "msw";
import type { components } from "../../api/schema";
import type { MixesStore } from "./mixes";
import { sortRows } from "./sort";

type Tag = components["schemas"]["TagOut"];
type TagPage = components["schemas"]["TagPage"];

interface ErrorBody {
  code: string;
  message: string;
}

type IdParams = { id: string };

const DEFAULT_LIMIT = 50;

/** What a tag row holds; `mix` and `slug_valid` come from the handlers. */
export type TagRow = Omit<Tag, "mix" | "slug_valid">;

export function tagFixture(overrides: Partial<TagRow> = {}): TagRow {
  return {
    id: 1,
    uid: "04:A1:B2:C3",
    first_seen_at: "2026-01-01T00:00:00.000Z",
    first_seen_device_id: "kitchen",
    first_slug: "zelda",
    last_seen_at: "2026-01-01T00:00:00.000Z",
    last_seen_device_id: "kitchen",
    last_slug: "zelda",
    rewritten: false,
    ...overrides,
  };
}

/** The server's matching rules, close enough for tests. */
function withMix(row: TagRow, mixes: MixesStore): Tag {
  const slug = row.last_slug.trim().toLowerCase();
  const mix = mixes.mixes.find((m) => m.slug === slug);
  return {
    ...row,
    slug_valid: /^[a-z0-9/_-]{1,128}$/.test(slug),
    mix: mix ? { id: mix.id, name: mix.name } : null,
  };
}

/**
 * Install with `server.use(...tagsHandlers(rows, mixes))`. Mixes come
 * from the mixes store, so creating one there maps its tags.
 */
export function tagsHandlers(rows: TagRow[], mixes: MixesStore) {
  return [
    http.get<never, never, TagPage>("*/api/tags", ({ request }) => {
      const query = new URL(request.url).searchParams;
      const limit = Number(query.get("limit") ?? DEFAULT_LIMIT);
      const offset = Number(query.get("offset") ?? 0);
      const hasMix = query.get("has_mix");
      const tags = rows
        .map((row) => withMix(row, mixes))
        .filter(
          (tag) =>
            hasMix === null || (tag.mix !== null) === (hasMix === "true"),
        );
      const sorted = sortRows(tags, query, {
        first_seen_at: (tag) => tag.first_seen_at,
        last_seen_at: (tag) => tag.last_seen_at,
        last_slug: (tag) => tag.last_slug.toLowerCase(),
      });
      return HttpResponse.json({
        items: sorted.slice(offset, offset + limit),
        total: sorted.length,
        limit,
        offset,
      });
    }),

    http.get<IdParams, never, Tag | ErrorBody>(
      "*/api/tags/:id",
      ({ params }) => {
        const row = rows.find((tag) => tag.id === Number(params.id));
        return row
          ? HttpResponse.json(withMix(row, mixes))
          : HttpResponse.json(
              { code: "not_found", message: "not found" },
              { status: 404 },
            );
      },
    ),
  ];
}
