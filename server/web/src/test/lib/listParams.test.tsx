import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation, useNavigationType } from "react-router";
import { describe, expect, test } from "vitest";
import {
  type ListParamsOptions,
  type SortOrder,
  useListParams,
} from "../../lib/listParams";

type TagSort = "id" | "name" | "last_seen_at";

const FILTERS = { search: "text", has_mix: "flag", view: "choice" } as const;

const OPTIONS: ListParamsOptions<TagSort, typeof FILTERS> = {
  sorts: ["id", "name", "last_seen_at"],
  defaultSort: "last_seen_at",
  defaultOrder: "desc",
  filters: FILTERS,
};

function setup(
  search = "",
  options: Partial<ListParamsOptions<TagSort, typeof FILTERS>> = {},
  state: unknown = null,
) {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={[{ pathname: "/tags", search, state }]}>
        {children}
      </MemoryRouter>
    );
  }
  return renderHook(
    () => ({
      list: useListParams({ ...OPTIONS, ...options }),
      location: useLocation(),
      navigationType: useNavigationType(),
    }),
    { wrapper: Wrapper },
  ).result;
}

describe("reading", () => {
  test("an empty URL gives the defaults", () => {
    const { list } = setup().current;

    expect(list.page).toBe(1);
    expect(list.sort).toBe("last_seen_at");
    expect(list.order).toBe("desc");
    expect(list.filters).toEqual({});
    expect(list.query).toEqual({
      limit: 50,
      offset: 0,
      sort: "last_seen_at",
      order: "desc",
    });
  });

  test("order defaults to asc when no default is given", () => {
    const { list } = setup("", { defaultOrder: undefined }).current;
    expect(list.order).toBe("asc");
  });

  test("reads every param", () => {
    const { list } = setup(
      "?page=3&sort=name&order=asc&search=%20kid%20&has_mix=false",
    ).current;

    expect(list.page).toBe(3);
    expect(list.sort).toBe("name");
    expect(list.order).toBe("asc");
    expect(list.filters).toEqual({ search: "kid", has_mix: false });
    expect(list.query).toEqual({
      limit: 50,
      offset: 100,
      sort: "name",
      order: "asc",
      search: "kid",
      has_mix: false,
    });
  });

  test("the page size sets limit and offset", () => {
    const { list } = setup("?page=2", { pageSize: 20 }).current;
    expect(list.query).toMatchObject({ limit: 20, offset: 20 });
  });

  test.each(["0", "-1", "1.5", "two", ""])("page %j is page 1", (page) => {
    expect(setup(`?page=${page}`).current.list.page).toBe(1);
  });

  test("an unknown sort or order falls back to the default", () => {
    const { list } = setup("?sort=email&order=up").current;
    expect(list.sort).toBe("last_seen_at");
    expect(list.order).toBe("desc");
  });

  test.each(["yes", "1", "TRUE", ""])("flag %j is unset", (raw) => {
    const { list } = setup(`?has_mix=${raw}`).current;
    expect(list.filters).toEqual({});
    expect(list.query).not.toHaveProperty("has_mix");
  });

  test("blank text is unset", () => {
    expect(setup("?search=%20%20").current.list.filters).toEqual({});
  });

  test("has_mix=true is true", () => {
    expect(setup("?has_mix=true").current.list.filters).toEqual({
      has_mix: true,
    });
  });
});

describe("writing", () => {
  test("setPage keeps the rest of the URL and drops page 1", () => {
    const result = setup("?sort=name&other=kept");

    act(() => result.current.list.setPage(4));
    expect(result.current.location.search).toBe("?sort=name&other=kept&page=4");

    act(() => result.current.list.setPage(1));
    expect(result.current.location.search).toBe("?sort=name&other=kept");
  });

  test.each<[TagSort, SortOrder, string]>([
    ["name", "asc", "?sort=name&order=asc"],
    ["name", "desc", "?sort=name"],
    ["last_seen_at", "asc", "?order=asc"],
    ["last_seen_at", "desc", ""],
  ])("setSort(%s, %s) leaves defaults out", (sort, order, search) => {
    const result = setup("?sort=id&order=asc");

    act(() => result.current.list.setSort(sort, order));
    expect(result.current.location.search).toBe(search);
    expect(result.current.list.sort).toBe(sort);
    expect(result.current.list.order).toBe(order);
  });

  test("setSort goes back to page 1", () => {
    const result = setup("?page=3");

    act(() => result.current.list.setSort("name", "asc"));
    expect(result.current.list.page).toBe(1);
    expect(result.current.location.search).not.toContain("page");
  });

  test("setFilter goes back to page 1", () => {
    const result = setup("?page=3&search=old");

    act(() => result.current.list.setFilter("has_mix", false));
    expect(result.current.location.search).toBe("?search=old&has_mix=false");
  });

  test("text is trimmed, and blank or undefined removes it", () => {
    const result = setup();

    act(() => result.current.list.setFilter("search", "  kid  "));
    expect(result.current.location.search).toBe("?search=kid");

    act(() => result.current.list.setFilter("search", "   "));
    expect(result.current.location.search).toBe("");

    act(() => result.current.list.setFilter("search", "kid"));
    act(() => result.current.list.setFilter("search", undefined));
    expect(result.current.location.search).toBe("");
  });

  test("a flag can be cleared", () => {
    const result = setup("?has_mix=true");

    act(() => result.current.list.setFilter("has_mix", undefined));
    expect(result.current.list.filters).toEqual({});
    expect(result.current.location.search).toBe("");
  });

  test("text filters replace the history entry; the rest push", () => {
    const result = setup();

    act(() => result.current.list.setFilter("search", "kid"));
    expect(result.current.navigationType).toBe("REPLACE");

    act(() => result.current.list.setFilter("has_mix", true));
    expect(result.current.navigationType).toBe("PUSH");

    act(() => result.current.list.setFilter("search", "kid2"));
    act(() => result.current.list.setFilter("view", "shared"));
    expect(result.current.navigationType).toBe("PUSH");
    expect(result.current.list.filters.view).toBe("shared");

    act(() => result.current.list.setFilter("search", "kids"));
    act(() => result.current.list.setSort("name", "asc"));
    expect(result.current.navigationType).toBe("PUSH");

    act(() => result.current.list.setFilter("search", "kid"));
    act(() => result.current.list.setPage(2));
    expect(result.current.navigationType).toBe("PUSH");
  });

  test("every setter keeps the router state", () => {
    const open = { openTag: "tag-1" };
    const result = setup("", {}, open);

    act(() => result.current.list.setPage(2));
    expect(result.current.location.state).toEqual(open);
    act(() => result.current.list.setSort("name", "asc"));
    expect(result.current.location.state).toEqual(open);
    act(() => result.current.list.setFilter("search", "kid"));
    expect(result.current.location.state).toEqual(open);
    act(() => result.current.list.setFilter("has_mix", false));
    expect(result.current.location.state).toEqual(open);
  });
});

describe("pageSearch", () => {
  test("keeps the rest of the URL", () => {
    const { list } = setup("?page=5&sort=name&search=kid").current;

    expect(list.pageSearch(2)).toBe("?page=2&sort=name&search=kid");
    expect(list.pageSearch(1)).toBe("?sort=name&search=kid");
  });

  test("is empty when nothing is left", () => {
    expect(setup("?page=5").current.list.pageSearch(1)).toBe("");
  });
});
