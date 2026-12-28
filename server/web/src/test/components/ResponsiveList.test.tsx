import { screen, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { LocationDisplay } from "../LocationDisplay";
import { renderWithProviders } from "../render";
import {
  type Column,
  type ListSort,
  ResponsiveList,
} from "../../components/ResponsiveList";
import type { SortOrder } from "../../lib/listParams";

interface Person {
  id: number;
  name: string;
  role: string;
}

const PEOPLE: Person[] = [
  { id: 1, name: "Owner", role: "Admin" },
  { id: 2, name: "Kid", role: "Listener" },
];

const COLUMNS: Column<Person>[] = [
  { id: "role", header: "Role", render: (p) => p.role },
  { id: "name", header: "Name", render: (p) => p.name, primary: true },
];

function screenSize(wide: boolean) {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) =>
      ({
        matches: wide && query.includes("min-width"),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
      }) as unknown as MediaQueryList,
  );
}

function renderList(
  props: Partial<Parameters<typeof ResponsiveList<Person>>[0]> = {},
) {
  return renderWithProviders(
    <ResponsiveList
      rows={PEOPLE}
      rowKey={(p) => p.id}
      columns={COLUMNS}
      empty={<p>Nobody here</p>}
      {...props}
    />,
  );
}

describe("on a wide screen", () => {
  test("renders a table with every column", () => {
    screenSize(true);
    renderList();
    const table = screen.getByRole("table");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((th) => th.textContent),
    ).toEqual(["Role", "Name"]);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      "AdminOwner",
      "ListenerKid",
    ]);
  });

  test("rowHref puts one link per row, on the primary cell", () => {
    screenSize(true);
    renderList({ rowHref: (p) => `/people/${p.id}` });
    const links = screen.getAllByRole("link");
    expect(
      links.map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Owner", "/people/1"],
      ["Kid", "/people/2"],
    ]);
  });

  test("without rowHref nothing is a link", () => {
    screenSize(true);
    renderList();
    expect(screen.queryAllByRole("link")).toEqual([]);
  });
});

describe("on a phone", () => {
  test("renders cards titled by the primary column", () => {
    screenSize(false);
    renderList();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    const owner = screen.getByText("Owner");
    const card = owner.closest(".mantine-Card-root") as HTMLElement;
    expect(within(card).getByText("Role")).toBeInTheDocument();
    expect(within(card).getByText("Admin")).toBeInTheDocument();
    expect(within(card).queryByText("Name")).not.toBeInTheDocument();
  });

  test("rowHref makes each card a link", () => {
    screenSize(false);
    renderList({ rowHref: (p) => `/people/${p.id}` });
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/people/1",
      "/people/2",
    ]);
    expect(links[0]).toHaveTextContent("Owner");
    expect(links[0]).toHaveTextContent("Admin");
  });
});

test.each([true, false])(
  "onRowClick takes a plain click instead of the link (wide: %s)",
  async (wide) => {
    screenSize(wide);
    const onRowClick = vi.fn();
    const { user } = renderWithProviders(
      <>
        <ResponsiveList
          rows={PEOPLE}
          rowKey={(p) => p.id}
          columns={COLUMNS}
          rowHref={(p) => `/people/${p.id}`}
          onRowClick={onRowClick}
          empty={null}
        />
        <LocationDisplay />
      </>,
    );
    const kid = screen.getByRole("link", { name: /Kid/ });

    await user.click(kid);
    expect(onRowClick).toHaveBeenCalledExactlyOnceWith(PEOPLE[1]);
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);

    await user.keyboard("{Control>}");
    await user.click(kid);
    await user.keyboard("{/Control}");
    expect(onRowClick).toHaveBeenCalledOnce();
    expect(kid).toHaveAttribute("href", "/people/2");
  },
);

test.each([true, false])(
  "row actions sit outside the row link (wide: %s)",
  async (wide) => {
    screenSize(wide);
    const onRowClick = vi.fn();
    const onAction = vi.fn<(person: Person) => void>();
    const { user } = renderList({
      rowHref: (p) => `/people/${p.id}`,
      onRowClick,
      rowActions: (p) => (
        <button
          type="button"
          onClick={() => {
            onAction(p);
          }}
        >
          Act on {p.name}
        </button>
      ),
    });
    const button = screen.getByRole("button", { name: "Act on Kid" });

    expect(button.closest("a")).toBeNull();
    await user.click(button);
    expect(onAction).toHaveBeenCalledExactlyOnceWith(PEOPLE[1]);
    expect(onRowClick).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: /Kid/ })).toHaveAttribute(
      "href",
      "/people/2",
    );
  },
);

test.each([true, false])("no rows shows the empty state (wide: %s)", (wide) => {
  screenSize(wide);
  renderList({ rows: [] });
  expect(screen.getByText("Nobody here")).toBeInTheDocument();
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
});

test("the first column is primary when none is marked", () => {
  screenSize(true);
  renderList({
    columns: COLUMNS.map((column) => ({ ...column, primary: false })),
    rowHref: (p) => `/people/${p.id}`,
  });
  expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual([
    "Admin",
    "Listener",
  ]);
});

type PersonSort = "id" | "name" | "joined";

const SORTABLE: Column<Person, PersonSort>[] = [
  { id: "role", header: "Role", render: (p) => p.role },
  {
    id: "name",
    header: "Name",
    render: (p) => p.name,
    primary: true,
    sort: { field: "name" },
  },
  {
    id: "joined",
    header: "Joined",
    render: () => "",
    sort: { field: "joined", firstOrder: "desc" },
  },
];

const BY_ID: ListSort<PersonSort> = { field: "id", order: "asc" };

function renderSortable(
  sort: ListSort<PersonSort> = BY_ID,
  props: Partial<Parameters<typeof ResponsiveList<Person, PersonSort>>[0]> = {},
) {
  const onSortChange = vi.fn();
  const rendered = renderWithProviders(
    <ResponsiveList
      rows={PEOPLE}
      rowKey={(p) => p.id}
      columns={SORTABLE}
      rowHref={(p) => `/people/${p.id}`}
      empty={<p>Nobody here</p>}
      sort={sort}
      defaultSort={BY_ID}
      onSortChange={onSortChange}
      {...props}
    />,
  );
  return { ...rendered, onSortChange };
}

describe("sorting on a wide screen", () => {
  test("only sortable headers are buttons", () => {
    screenSize(true);
    renderSortable();
    const headers = screen.getAllByRole("columnheader");
    expect(within(headers[0]).queryByRole("button")).not.toBeInTheDocument();
    expect(within(headers[1]).getByRole("button")).toHaveTextContent("Name");
    expect(within(headers[2]).getByRole("button")).toHaveTextContent("Joined");
  });

  test("aria-sort is only on the active column", () => {
    screenSize(true);
    renderSortable({ field: "joined", order: "desc" });
    expect(
      screen
        .getAllByRole("columnheader")
        .map((th) => th.getAttribute("aria-sort")),
    ).toEqual([null, null, "descending"]);
  });

  test("the default sort marks no column", () => {
    screenSize(true);
    renderSortable();
    for (const th of screen.getAllByRole("columnheader")) {
      expect(th).not.toHaveAttribute("aria-sort");
    }
  });

  test.each<[string, ListSort<PersonSort>, ListSort<PersonSort>]>([
    ["Name", BY_ID, { field: "name", order: "asc" }],
    ["Name", { field: "name", order: "asc" }, { field: "name", order: "desc" }],
    ["Name", { field: "name", order: "desc" }, BY_ID],
    ["Joined", BY_ID, { field: "joined", order: "desc" }],
    [
      "Joined",
      { field: "joined", order: "desc" },
      { field: "joined", order: "asc" },
    ],
    ["Joined", { field: "joined", order: "asc" }, BY_ID],
    [
      "Joined",
      { field: "name", order: "desc" },
      { field: "joined", order: "desc" },
    ],
  ])("clicking %s from %j gives %j", async (header, from, to) => {
    screenSize(true);
    const { user, onSortChange } = renderSortable(from);

    await user.click(screen.getByRole("button", { name: header }));
    expect(onSortChange).toHaveBeenCalledExactlyOnceWith(to);
  });

  test("a header click doesn't follow a row link", async () => {
    screenSize(true);
    const { user } = renderWithProviders(
      <>
        <ResponsiveList
          rows={PEOPLE}
          rowKey={(p) => p.id}
          columns={SORTABLE}
          rowHref={(p) => `/people/${p.id}`}
          empty={null}
          sort={BY_ID}
          defaultSort={BY_ID}
          onSortChange={() => {}}
        />
        <LocationDisplay />
      </>,
    );

    await user.click(screen.getByRole("button", { name: "Name" }));
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
  });

  test("without onSortChange headers are plain text", () => {
    screenSize(true);
    renderSortable(BY_ID, { onSortChange: undefined });
    expect(screen.queryAllByRole("button")).toEqual([]);
  });
});

describe("sorting on a phone", () => {
  test("the select lists the default and the sortable columns", async () => {
    screenSize(false);
    const { user } = renderSortable();
    const select = screen.getByRole("combobox", { name: "Sort by" });
    expect(select).toHaveValue("Default order");

    await user.click(select);
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Default order",
      "Name",
      "Joined",
    ]);
  });

  test("the default isn't repeated when it is a column", async () => {
    screenSize(false);
    const byName: ListSort<PersonSort> = { field: "name", order: "asc" };
    const { user } = renderSortable(byName, { defaultSort: byName });
    const select = screen.getByRole("combobox", { name: "Sort by" });
    expect(select).toHaveValue("Name");

    await user.click(select);
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Name",
      "Joined",
    ]);
  });

  test("picking a column uses its first order", async () => {
    screenSize(false);
    const { user, onSortChange } = renderSortable();

    await user.click(screen.getByRole("combobox", { name: "Sort by" }));
    await user.click(await screen.findByRole("option", { name: "Joined" }));
    expect(onSortChange).toHaveBeenCalledExactlyOnceWith({
      field: "joined",
      order: "desc",
    });
  });

  test("picking the default goes back to it", async () => {
    screenSize(false);
    const { user, onSortChange } = renderSortable({
      field: "name",
      order: "desc",
    });

    await user.click(screen.getByRole("combobox", { name: "Sort by" }));
    await user.click(
      await screen.findByRole("option", { name: "Default order" }),
    );
    expect(onSortChange).toHaveBeenCalledExactlyOnceWith(BY_ID);
  });

  test.each<[SortOrder, string, SortOrder]>([
    ["asc", "Ascending", "desc"],
    ["desc", "Descending", "asc"],
  ])("the %s toggle flips the order", async (order, label, next) => {
    screenSize(false);
    const { user, onSortChange } = renderSortable({ field: "name", order });

    await user.click(screen.getByRole("button", { name: label }));
    expect(onSortChange).toHaveBeenCalledExactlyOnceWith({
      field: "name",
      order: next,
    });
  });

  test("no controls without onSortChange or rows", () => {
    screenSize(false);
    const { unmount } = renderSortable(BY_ID, { onSortChange: undefined });
    expect(screen.queryByText("Sort by")).not.toBeInTheDocument();
    unmount();

    renderSortable(BY_ID, { rows: [] });
    expect(screen.queryByText("Sort by")).not.toBeInTheDocument();
    expect(screen.getByText("Nobody here")).toBeInTheDocument();
  });
});
