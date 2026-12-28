import { http, HttpResponse } from "msw";
import type { components } from "../../api/schema";

type BrowseNode = components["schemas"]["BrowseNodeOut"];
type BrowsePage = components["schemas"]["BrowsePageOut"];

interface ErrorBody {
  code: string;
  message: string;
}

type IdParams = { id: string };

export function nodeFixture(overrides: Partial<BrowseNode> = {}): BrowseNode {
  return {
    id: "node",
    title: "Node",
    subtitle: null,
    type: "track",
    kind: "item",
    browsable: false,
    ...overrides,
  };
}

export interface Library {
  roots: BrowseNode[];
  /** Child nodes by parent id. */
  children: Record<string, BrowseNode[]>;
  /**
   * The most a page returns. Below the request's `limit` it stands in for a
   * source that drops nodes it can't play: a short page with more after it.
   */
  pageSize?: number;
  /** Searches whose answer is cut short. */
  truncated?: string[];
  /** Source ids that answer `source_unavailable`. */
  unavailable?: number[];
}

/** Install with `server.use(...browseHandlers(library))`. */
export function browseHandlers(library: Library) {
  return [
    http.get<IdParams, never, BrowsePage | ErrorBody>(
      "*/api/sources/:id/items",
      ({ params, request }) => {
        if (library.unavailable?.includes(Number(params.id))) {
          return HttpResponse.json(
            {
              code: "source_unavailable",
              message: "the media source is unavailable",
            },
            { status: 502 },
          );
        }
        const query = new URL(request.url).searchParams;
        const parent = query.get("parent");
        const search = query.get("search")?.toLowerCase();
        if (search) {
          const all = [
            ...library.roots,
            ...Object.values(library.children).flat(),
          ];
          return HttpResponse.json({
            items: all.filter((n) => n.title.toLowerCase().includes(search)),
            next_offset: null,
            truncated: library.truncated?.includes(search) ?? false,
          });
        }
        if (parent === null) {
          return HttpResponse.json({
            items: library.roots,
            next_offset: null,
            truncated: false,
          });
        }
        const all = library.children[parent] ?? [];
        const offset = Number(query.get("offset") ?? 0);
        const limit = Number(query.get("limit") ?? 50);
        const items = all.slice(
          offset,
          offset + Math.min(limit, library.pageSize ?? limit),
        );
        const end = offset + items.length;
        return HttpResponse.json({
          items,
          next_offset: end < all.length ? end : null,
          truncated: false,
        });
      },
    ),
  ];
}
