import { notifications } from "@mantine/notifications";
import { type queries, screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, test } from "vitest";
import { App } from "../../../App";
import type { components } from "../../../api/schema";
import { createDevicesStore, devicesHandlers } from "../../handlers/devices";
import {
  createMappingsStore,
  mappingFixture,
  mappingsHandlers,
  type MappingsStore,
} from "../../handlers/mappings";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

type Entry = components["schemas"]["EntryOut"];
type Panel = ReturnType<typeof within<typeof queries>>;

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

const ENTRIES = [
  entry({ id: 10, item: "track-1", title: "Song of Storms" }),
  entry({ id: 11, item: "album-7", kind: "collection", status: "unknown" }),
  entry({ id: 12, item: "track-3", title: "Gerudo Valley", status: "missing" }),
  entry({
    id: 13,
    source_id: 2,
    source_name: null,
    source_usable: false,
    item: "track-4",
    title: "Lost Woods",
  }),
];

let store: MappingsStore;
let saves: unknown[];
let checks: number;

beforeEach(() => {
  store = createMappingsStore([
    mappingFixture({ id: 1, name: "Zelda", entries: ENTRIES }),
    mappingFixture({ id: 2, name: "Empty", slug: "empty", entries: [] }),
  ]);
  saves = [];
  checks = 0;
  server.use(
    // Return nothing, so MSW falls through to the store's handlers.
    http.put("*/api/mappings/:id", async ({ request }) => {
      saves.push(await request.clone().json());
    }),
    http.post("*/api/mappings/:id/check", () => {
      checks += 1;
    }),
    ...mappingsHandlers(store),
    ...devicesHandlers(createDevicesStore([])),
  );
});

afterEach(() => {
  notifications.clean();
});

async function open(id = 1, name = "Zelda") {
  const view = renderWithProviders(<App />, { route: `/mappings/${id}` });
  const region = await screen.findByRole("region", { name });
  const panel = within(region);
  return {
    ...view,
    panel,
    entries: within(panel.getByRole("region", { name: "Entries" })),
  };
}

const rows = (entries: Panel) => entries.getAllByRole("listitem");
const order = (entries: Panel) =>
  entries
    .getAllByRole("button", { name: /^Remove / })
    .map((button) => button.getAttribute("aria-label")?.replace("Remove ", ""));
const checkButton = (entries: Panel) =>
  entries.getByRole("button", { name: "Check entries" });

test("each row shows its title, source, kind and health", async () => {
  const { entries } = await open();
  const [found, untitled, missing, unusable] = rows(entries).map((row) =>
    within(row),
  );

  expect(found.getByText("Song of Storms")).toBeInTheDocument();
  expect(found.getByText("Home")).toBeInTheDocument();
  expect(found.getByRole("img", { name: "Item" })).toBeInTheDocument();
  expect(found.getByText("Found")).toBeInTheDocument();

  expect(untitled.getByText("album-7")).toBeInTheDocument();
  expect(untitled.getByRole("img", { name: "Collection" })).toBeInTheDocument();
  expect(untitled.getByText("Not checked")).toBeInTheDocument();

  expect(missing.getByText("Missing")).toBeInTheDocument();

  expect(unusable.getByText("Deleted source")).toBeInTheDocument();
  expect(unusable.getByText("Source unavailable")).toBeInTheDocument();
  expect(unusable.queryByText("Found")).toBeNull();
});

test("a mapping with no entries says the tag plays nothing", async () => {
  const { entries } = await open(2, "Empty");
  expect(
    entries.getByText("This tag plays nothing until you add an entry."),
  ).toBeInTheDocument();
  expect(checkButton(entries)).toHaveAttribute("aria-disabled", "true");
});

test("moving and removing rows changes the Save body", async () => {
  const { panel, entries, user } = await open();

  expect(
    entries.getByRole("button", { name: "Move Song of Storms up" }),
  ).toBeDisabled();
  expect(
    entries.getByRole("button", { name: "Move Lost Woods down" }),
  ).toBeDisabled();

  await user.click(
    entries.getByRole("button", { name: "Move Gerudo Valley up" }),
  );
  await user.click(
    entries.getByRole("button", { name: "Remove Song of Storms" }),
  );
  expect(order(entries)).toEqual(["Gerudo Valley", "album-7", "Lost Woods"]);

  await user.click(panel.getByRole("button", { name: "Save" }));

  expect(await screen.findByText("Saved.")).toBeInTheDocument();
  expect(saves).toEqual([
    expect.objectContaining({
      entries: [
        {
          id: 12,
          source_id: 1,
          item: "track-3",
          kind: "item",
          title: "Gerudo Valley",
        },
        {
          id: 11,
          source_id: 1,
          item: "album-7",
          kind: "collection",
          title: null,
        },
        {
          id: 13,
          source_id: 2,
          item: "track-4",
          kind: "item",
          title: "Lost Woods",
        },
      ],
    }),
  ]);
});

test("Discard brings removed and moved rows back", async () => {
  const { panel, entries, user } = await open();
  await user.click(entries.getByRole("button", { name: "Remove album-7" }));
  await user.click(entries.getByRole("button", { name: "Move Lost Woods up" }));

  await user.click(panel.getByRole("button", { name: "Discard" }));

  expect(order(entries)).toEqual([
    "Song of Storms",
    "album-7",
    "Gerudo Valley",
    "Lost Woods",
  ]);
});

test("focus follows the row it moved, and moves on after a remove", async () => {
  const { entries, user } = await open();

  entries.getByRole("button", { name: "Move Song of Storms down" }).focus();
  await user.keyboard("{Enter}");
  expect(order(entries)[1]).toBe("Song of Storms");
  expect(
    entries.getByRole("button", { name: "Move Song of Storms down" }),
  ).toHaveFocus();

  await user.keyboard("{Enter}");
  await user.keyboard(" ");
  expect(order(entries)[3]).toBe("Song of Storms");
  // Down is disabled at the bottom, so focus moves to Up.
  expect(
    entries.getByRole("button", { name: "Move Song of Storms up" }),
  ).toHaveFocus();

  entries.getByRole("button", { name: "Remove album-7" }).focus();
  await user.keyboard("{Enter}");
  expect(
    entries.getByRole("button", { name: "Remove Gerudo Valley" }),
  ).toHaveFocus();

  entries.getByRole("button", { name: "Remove Song of Storms" }).focus();
  await user.keyboard("{Enter}");
  expect(
    entries.getByRole("button", { name: "Remove Lost Woods" }),
  ).toHaveFocus();

  await user.keyboard("{Enter}");
  await user.keyboard("{Enter}");
  expect(entries.queryAllByRole("listitem")).toEqual([]);
  expect(checkButton(entries)).toHaveFocus();
});

test("Check entries waits for unsaved changes to be saved", async () => {
  const { entries, user } = await open();
  await user.click(entries.getByRole("button", { name: "Remove album-7" }));

  const button = checkButton(entries);
  expect(button).toHaveAttribute("aria-disabled", "true");
  await user.hover(button);
  expect(
    await screen.findByText("Save your changes first."),
  ).toBeInTheDocument();
  await user.click(button);
  expect(checks).toBe(0);
});

test("Check entries refreshes the statuses and keeps focus", async () => {
  store.checkResults = { "track-1": "missing" };
  const { entries, user } = await open();

  checkButton(entries).focus();
  await user.keyboard("{Enter}");

  expect(await screen.findByText("Entries checked.")).toBeInTheDocument();
  expect(checks).toBe(1);
  const [first, untitled] = rows(entries).map((row) => within(row));
  await waitFor(() => expect(first.getByText("Missing")).toBeInTheDocument());
  expect(untitled.getByText("Found")).toBeInTheDocument();
  expect(checkButton(entries)).toHaveFocus();
  expect(checkButton(entries)).not.toHaveAttribute("aria-disabled");
});

test("checking a mapping deleted elsewhere closes the drawer", async () => {
  const { entries, user } = await open();
  store.mappings = store.mappings.filter((m) => m.id !== 1);

  await user.click(checkButton(entries));

  expect(
    await screen.findByText("This mapping was deleted."),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Zelda" })).toBeNull(),
  );
});

test("a server error on an entry shows on its row and moves with it", async () => {
  server.use(
    http.put("*/api/mappings/:id", () =>
      HttpResponse.json(
        {
          code: "invalid_request",
          message: "is already in this mapping",
          field: "entries.2.item",
        },
        { status: 422 },
      ),
    ),
  );
  const { panel, entries, user } = await open();
  await user.click(
    entries.getByRole("button", { name: "Remove Song of Storms" }),
  );

  await user.click(panel.getByRole("button", { name: "Save" }));

  const lost = () => rows(entries)[2];
  expect(
    await within(lost()).findByText("is already in this mapping"),
  ).toBeInTheDocument();

  await user.click(entries.getByRole("button", { name: "Move Lost Woods up" }));
  expect(
    within(rows(entries)[1]).getByText("is already in this mapping"),
  ).toBeInTheDocument();
  expect(
    within(rows(entries)[2]).queryByText("is already in this mapping"),
  ).toBeNull();
});

const entriesNow = () =>
  within(screen.getByRole("region", { name: "Entries" }));

async function rename(panel: Panel, user: UserEvent) {
  await user.type(panel.getByRole("textbox", { name: /^Name/ }), " Songs");
  await user.click(panel.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Saved.")).toBeInTheDocument();
}

test("a save that leaves entries unchecked checks them quietly", async () => {
  const { panel, user } = await open();
  await rename(panel, user);

  expect(checks).toBe(1);
  await waitFor(() =>
    expect(
      within(rows(entriesNow())[1]).getByText("Found"),
    ).toBeInTheDocument(),
  );
  expect(screen.queryByText("Entries checked.")).toBeNull();
});

test("a save with every entry checked doesn't check", async () => {
  store.mappings[0].entries = [ENTRIES[0], ENTRIES[2]];
  const { panel, user } = await open();
  await rename(panel, user);
  expect(checks).toBe(0);
});

test("a check that fails after a save is silent", async () => {
  server.use(
    http.post("*/api/mappings/:id/check", () =>
      HttpResponse.json(
        { code: "source_unavailable", message: "unavailable" },
        { status: 502 },
      ),
    ),
  );
  const { panel, user } = await open();
  await rename(panel, user);

  expect(
    within(rows(entriesNow())[1]).getByText("Not checked"),
  ).toBeInTheDocument();
  expect(screen.queryByText("The media source isn't reachable.")).toBeNull();
  expect(screen.queryByText("Something went wrong")).toBeNull();
});
