import { notifications } from "@mantine/notifications";
import { type queries, screen, waitFor, within } from "@testing-library/react";
import { http } from "msw";
import { afterEach, beforeEach, expect, test } from "vitest";
import { App } from "../../../App";
import type { components } from "../../../api/schema";
import {
  browseHandlers,
  type Library,
  nodeFixture,
} from "../../handlers/browse";
import { createDevicesStore, devicesHandlers } from "../../handlers/devices";
import {
  createMappingsStore,
  mappingFixture,
  mappingsHandlers,
  type MappingsStore,
} from "../../handlers/mappings";
import {
  createSourcesStore,
  sourceFixture,
  sourcesHandlers,
  type SourcesStore,
} from "../../handlers/sources";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

type Entry = components["schemas"]["EntryOut"];
type Scope = ReturnType<typeof within<typeof queries>>;

function entry(overrides: Partial<Entry>): Entry {
  return {
    id: 1,
    source_id: 1,
    source_name: "Home",
    source_usable: true,
    item: "item",
    kind: "item",
    title: null,
    status: "ok",
    status_checked_at: null,
    ...overrides,
  };
}

const OCARINA = nodeFixture({
  id: "ocarina",
  title: "Ocarina OST",
  subtitle: "Koji Kondo",
  type: "album",
  kind: "collection",
  browsable: true,
});

function library(): Library {
  return {
    roots: [
      nodeFixture({
        id: "music",
        title: "Music",
        type: "library",
        kind: null,
        browsable: true,
      }),
    ],
    children: {
      music: [
        OCARINA,
        nodeFixture({
          id: "kondo",
          title: "Koji Kondo",
          type: "artist",
          kind: null,
          browsable: true,
        }),
        nodeFixture({ id: "track-1", title: "Song of Storms" }),
      ],
      ocarina: [
        nodeFixture({ id: "t1", title: "Title Theme" }),
        nodeFixture({ id: "t2", title: "Kokiri Forest" }),
        nodeFixture({ id: "t3", title: "Gerudo Valley (remastered)" }),
      ],
    },
  };
}

let mappings: MappingsStore;
let sources: SourcesStore;
let shelf: Library;
let saves: unknown[];

beforeEach(() => {
  mappings = createMappingsStore([
    mappingFixture({
      id: 1,
      name: "Zelda",
      entries: [
        entry({ id: 10, item: "track-1", title: "Song of Storms" }),
        entry({
          id: 12,
          item: "gone",
          title: "Gerudo Valley",
          status: "missing",
        }),
      ],
    }),
  ]);
  mappings.sourceNames = { 1: "Home", 2: "Studio" };
  sources = createSourcesStore([
    sourceFixture({ id: 1, name: "Home" }),
    sourceFixture({
      id: 2,
      name: "Studio",
      base_url: "http://studio.local:8096",
    }),
    sourceFixture({
      id: 3,
      name: "Archive",
      base_url: "http://archive.local:8096",
      enabled: false,
    }),
  ]);
  shelf = library();
  saves = [];
  server.use(
    http.put("*/api/mappings/:id", async ({ request }) => {
      saves.push(await request.clone().json());
    }),
    ...mappingsHandlers(mappings),
    ...sourcesHandlers(sources),
    ...browseHandlers(shelf),
    ...devicesHandlers(createDevicesStore([])),
  );
});

afterEach(() => {
  notifications.clean();
});

async function openEditor() {
  const view = renderWithProviders(<App />, { route: "/mappings/1" });
  const panel = within(await screen.findByRole("region", { name: "Zelda" }));
  const entries = within(panel.getByRole("region", { name: "Entries" }));
  return { ...view, panel, entries };
}

async function openPicker() {
  const view = await openEditor();
  await view.user.click(
    view.entries.getByRole("button", { name: "Add entries" }),
  );
  const picker = within(
    await screen.findByRole("dialog", { name: "Add entries" }),
  );
  await picker.findByText("Music");
  return { ...view, picker };
}

const sourceSelect = (picker: Scope) =>
  picker.getByRole("combobox", { name: "Source" });
const location = (picker: Scope) =>
  within(picker.getByRole("navigation", { name: "Location" }));
const searchBox = (picker: Scope) =>
  picker.getByRole("textbox", { name: "Search" });
const rowAround = (element: HTMLElement) => {
  const row = element.closest("li");
  if (!row) throw new Error("not in a row");
  return within(row);
};
const rowOf = (scope: Scope, title: string) =>
  rowAround(scope.getByText(title));

test("browsing opens folders, and the breadcrumb goes back up", async () => {
  const { picker, user } = await openPicker();

  expect(sourceSelect(picker)).toHaveValue("Home");
  expect(
    rowOf(picker, "Music").getByRole("img", { name: "Library" }),
  ).toBeInTheDocument();
  expect(location(picker).getByText("Home")).toHaveAttribute(
    "aria-current",
    "location",
  );

  await user.click(picker.getByRole("button", { name: "Music" }));

  const album = rowAround(await picker.findByText("Ocarina OST"));
  expect(album.getByText("Koji Kondo")).toBeInTheDocument();
  expect(album.getByRole("img", { name: "Album" })).toBeInTheDocument();
  expect(
    album.getByRole("button", { name: "Add Ocarina OST" }),
  ).toBeInTheDocument();
  expect(
    rowAround(picker.getByRole("button", { name: "Koji Kondo" })).queryByRole(
      "button",
      { name: /^Add/ },
    ),
  ).toBeNull();
  expect(location(picker).getByText("Music")).toHaveFocus();

  await user.click(picker.getByRole("button", { name: "Ocarina OST" }));
  expect(await picker.findByText("Kokiri Forest")).toBeInTheDocument();
  expect(location(picker).getByText("Ocarina OST")).toHaveAttribute(
    "aria-current",
    "location",
  );

  await user.click(location(picker).getByRole("button", { name: "Home" }));
  expect(await picker.findByText("Music")).toBeInTheDocument();
  expect(picker.queryByText("Kokiri Forest")).toBeNull();
});

test("a search covers the whole source, and clearing it goes back to the folder", async () => {
  const { picker, user } = await openPicker();
  await user.click(picker.getByRole("button", { name: "Music" }));
  await picker.findByText("Ocarina OST");

  await user.type(searchBox(picker), "kokiri");

  expect(await picker.findByText("Kokiri Forest")).toBeInTheDocument();
  expect(picker.queryByRole("navigation", { name: "Location" })).toBeNull();

  await user.click(picker.getByRole("button", { name: "Clear search" }));

  expect(await picker.findByText("Ocarina OST")).toBeInTheDocument();
  expect(location(picker).getByText("Music")).toBeInTheDocument();

  await user.type(searchBox(picker), "ocarina");
  await waitFor(() =>
    expect(picker.queryByRole("navigation", { name: "Location" })).toBeNull(),
  );
  await user.click(await picker.findByRole("button", { name: "Ocarina OST" }));

  expect(await picker.findByText("Kokiri Forest")).toBeInTheDocument();
  expect(searchBox(picker)).toHaveValue("");
  expect(location(picker).getByText("Ocarina OST")).toHaveFocus();
  expect(location(picker).queryByText("Music")).toBeNull();
});

test("a cut-short search asks for more words, and a miss says so", async () => {
  shelf.truncated = ["o"];
  const { picker, user } = await openPicker();

  await user.type(searchBox(picker), "o");
  expect(
    await picker.findByText(
      "There are more matches than shown. Add more words to narrow the search.",
    ),
  ).toBeInTheDocument();

  await user.type(searchBox(picker), "zzz");
  expect(await picker.findByText("No matches.")).toBeInTheDocument();
});

test("an empty folder says so", async () => {
  shelf.children.kondo = [];
  const { picker, user } = await openPicker();
  await user.click(picker.getByRole("button", { name: "Music" }));
  await user.click(await picker.findByRole("button", { name: "Koji Kondo" }));
  expect(await picker.findByText("Nothing here.")).toBeInTheDocument();
});

test("Load more follows next_offset, even after a short page", async () => {
  shelf.pageSize = 2;
  const { picker, user } = await openPicker();
  await user.click(picker.getByRole("button", { name: "Music" }));
  await user.click(await picker.findByRole("button", { name: "Ocarina OST" }));
  await picker.findByText("Kokiri Forest");
  expect(picker.queryByText("Gerudo Valley (remastered)")).toBeNull();

  await user.click(picker.getByRole("button", { name: "Load more" }));

  expect(
    await picker.findByText("Gerudo Valley (remastered)"),
  ).toBeInTheDocument();
  expect(picker.getByText("Title Theme")).toBeInTheDocument();
  expect(picker.queryByRole("button", { name: "Load more" })).toBeNull();
});

test("Add puts a new entry in the draft and keeps the picker open", async () => {
  const { picker, panel, entries, user } = await openPicker();
  await user.click(picker.getByRole("button", { name: "Music" }));
  await picker.findByText("Ocarina OST");

  expect(
    rowOf(picker, "Song of Storms").getByRole("button", { name: "Added" }),
  ).toHaveAttribute("aria-disabled", "true");

  await user.click(picker.getByRole("button", { name: "Add Ocarina OST" }));

  const added = rowOf(picker, "Ocarina OST").getByRole("button", {
    name: "Added",
  });
  expect(added).toHaveFocus();
  const row = rowAround(
    entries.getByRole("button", { name: "Remove Ocarina OST" }),
  );
  expect(row.getByText("Found")).toBeInTheDocument();
  expect(row.getByText("Home")).toBeInTheDocument();

  await user.click(picker.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await user.click(panel.getByRole("button", { name: "Save" }));

  expect(await screen.findByText("Saved.")).toBeInTheDocument();
  expect(saves).toEqual([
    expect.objectContaining({
      entries: [
        expect.objectContaining({ id: 10 }),
        expect.objectContaining({ id: 12 }),
        {
          source_id: 1,
          item: "ocarina",
          kind: "collection",
          title: "Ocarina OST",
        },
      ],
    }),
  ]);
  const saved = within(screen.getByRole("region", { name: "Entries" }));
  expect(
    rowAround(
      saved.getByRole("button", { name: "Remove Ocarina OST" }),
    ).getByText("Found"),
  ).toBeInTheDocument();
});

test("Replace picks a new item for a missing entry from its own source", async () => {
  const { panel, entries, user } = await openEditor();
  expect(
    entries.queryByRole("button", { name: "Replace Song of Storms" }),
  ).toBeNull();

  await user.click(
    entries.getByRole("button", { name: "Replace Gerudo Valley" }),
  );
  const picker = within(
    await screen.findByRole("dialog", { name: "Replace Gerudo Valley" }),
  );
  expect(sourceSelect(picker)).toBeDisabled();
  expect(sourceSelect(picker)).toHaveValue("Home");
  await user.click(await picker.findByRole("button", { name: "Music" }));
  await user.click(await picker.findByRole("button", { name: "Ocarina OST" }));
  await user.click(
    await picker.findByRole("button", {
      name: "Use Gerudo Valley (remastered)",
    }),
  );

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const remove = entries.getByRole("button", {
    name: "Remove Gerudo Valley (remastered)",
  });
  expect(remove).toHaveFocus();
  expect(
    rowOf(entries, "Gerudo Valley (remastered)").getByText("Found"),
  ).toBeInTheDocument();
  expect(entries.queryByRole("button", { name: /^Replace/ })).toBeNull();

  await user.click(panel.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Saved.")).toBeInTheDocument();
  expect(saves).toEqual([
    expect.objectContaining({
      entries: [
        expect.objectContaining({ id: 10 }),
        {
          id: 12,
          source_id: 1,
          item: "t3",
          kind: "item",
          title: "Gerudo Valley (remastered)",
        },
      ],
    }),
  ]);
});

test("an unreachable source shows in the picker, without a retry notice", async () => {
  shelf.unavailable = [1];
  const { entries, user } = await openEditor();
  await user.click(entries.getByRole("button", { name: "Add entries" }));
  const picker = within(
    await screen.findByRole("dialog", { name: "Add entries" }),
  );

  expect(
    await picker.findByText("The media source isn't reachable."),
  ).toBeInTheDocument();
  expect(picker.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  expect(screen.queryByText("Something went wrong")).toBeNull();
});

test("with no enabled source the picker says so", async () => {
  sources.sources = sources.sources.map((s) => ({ ...s, enabled: false }));
  const { entries, user } = await openEditor();
  await user.click(entries.getByRole("button", { name: "Add entries" }));
  expect(
    await screen.findByText("There are no enabled sources."),
  ).toBeInTheDocument();
});

// Last: the remembered source outlives the test.
test("only enabled sources are offered, and the last one picked is kept", async () => {
  const { picker, user, entries } = await openPicker();

  await user.click(sourceSelect(picker));
  expect(screen.queryByRole("option", { name: "Archive" })).toBeNull();
  await user.click(await screen.findByRole("option", { name: "Studio" }));
  await user.click(picker.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  await user.click(entries.getByRole("button", { name: "Add entries" }));
  const again = within(
    await screen.findByRole("dialog", { name: "Add entries" }),
  );
  expect(sourceSelect(again)).toHaveValue("Studio");
});
