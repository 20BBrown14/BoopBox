import { notifications } from "@mantine/notifications";
import { screen, waitFor, within } from "@testing-library/react";
import { http } from "msw";
import { afterEach, beforeEach, expect, test } from "vitest";
import { App } from "../../../App";
import { queryKeys } from "../../../api/queryKeys";
import {
  createDevicesStore,
  deviceFixture,
  devicesHandlers,
} from "../../handlers/devices";
import {
  createMappingsStore,
  mappingFixture,
  mappingsHandlers,
  type MappingsStore,
} from "../../handlers/mappings";
import { meHandler, userFixture } from "../../handlers/me";
import { tagFixture, tagsHandlers } from "../../handlers/tags";
import { LocationDisplay } from "../../LocationDisplay";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

const HOSTILE = '<img src=x onerror="alert(1)">';

let mappings: MappingsStore;
let queries: URLSearchParams[];

function rows() {
  return [
    tagFixture({
      id: 1,
      uid: "04:00:01",
      last_slug: "Zelda ",
      last_seen_at: "2026-01-03T00:00:00.000Z",
    }),
    tagFixture({
      id: 2,
      uid: "04:00:02",
      first_slug: "old",
      last_slug: "kirby",
      rewritten: true,
      first_seen_device_id: "attic",
      last_seen_device_id: "gone-box",
      last_seen_at: "2026-01-05T00:00:00.000Z",
    }),
    tagFixture({
      id: 3,
      uid: "04:00:03",
      first_slug: HOSTILE,
      last_slug: HOSTILE,
      last_seen_at: "2026-01-04T00:00:00.000Z",
    }),
  ];
}

function serve(tagRows = rows()) {
  server.use(
    // Return nothing, so MSW falls through to the tags handlers.
    http.get("*/api/tags", ({ request }) => {
      queries.push(new URL(request.url).searchParams);
    }),
    ...tagsHandlers(tagRows, mappings),
    ...mappingsHandlers(mappings),
    ...devicesHandlers(
      createDevicesStore([
        deviceFixture({ id: "kitchen", friendly_name: "Kitchen" }),
        deviceFixture({ id: "attic", friendly_name: "Attic" }),
      ]),
    ),
  );
}

beforeEach(() => {
  mappings = createMappingsStore([
    mappingFixture({ id: 7, name: "Zelda songs", slug: "zelda" }),
  ]);
  queries = [];
});

afterEach(() => {
  notifications.clean();
});

function renderTags(route = "/tags") {
  return renderWithProviders(
    <>
      <App />
      <LocationDisplay />
    </>,
    { route },
  );
}

const location = () => screen.getByTestId("location");

async function card(uid: string) {
  return within(await screen.findByRole("link", { name: new RegExp(uid) }));
}

function listedIds() {
  return screen
    .queryAllByRole("link")
    .map((link) => link.getAttribute("href") ?? "")
    .filter((href) => href.startsWith("/tags/"))
    .map((href) => Number(href.slice("/tags/".length)));
}

test("rows show the slug, the mapping or why there's none, and where it was last seen", async () => {
  serve();
  renderTags();

  const mapped = await card("04:00:01");
  expect(mapped.getByText("Zelda")).toBeInTheDocument();
  expect(mapped.getByText("Zelda songs")).toBeInTheDocument();
  expect(mapped.getByText("Kitchen")).toBeInTheDocument();

  const unmapped = await card("04:00:02");
  expect(unmapped.getByText("Not set up")).toBeInTheDocument();
  expect(unmapped.getByText("gone-box")).toBeInTheDocument();

  const foreign = await card("04:00:03");
  expect(foreign.getByText("Not a BoopBox tag")).toBeInTheDocument();
  expect(foreign.getByText(HOSTILE)).toBeInTheDocument();
  expect(document.querySelector("img[src=x]")).toBeNull();
});

test("the list starts with the last seen first", async () => {
  serve();
  renderTags();

  await card("04:00:01");
  expect(listedIds()).toEqual([2, 3, 1]);
  expect(queries[0]?.get("sort")).toBe("last_seen_at");
  expect(queries[0]?.get("order")).toBe("desc");
  expect(location()).toHaveTextContent(/^\/tags$/);
});

test("sorting by last slug goes in the URL and the request", async () => {
  serve();
  const { user } = renderTags();
  await card("04:00:01");

  await user.click(screen.getByRole("combobox", { name: "Sort by" }));
  await user.click(await screen.findByRole("option", { name: "Last slug" }));

  await waitFor(() => expect(listedIds()).toEqual([3, 2, 1]));
  expect(location()).toHaveTextContent(/^\/tags\?sort=last_slug&order=asc$/);
  expect(queries.at(-1)?.get("sort")).toBe("last_slug");
});

test("Not set up filters through the URL, and All clears it", async () => {
  serve();
  const { user } = renderTags();
  await card("04:00:01");

  await user.click(screen.getByRole("radio", { name: "Not set up" }));

  await waitFor(() => expect(listedIds()).toEqual([2, 3]));
  expect(location()).toHaveTextContent(/^\/tags\?mapped=false$/);
  expect(queries.at(-1)?.get("mapped")).toBe("false");

  await user.click(screen.getByRole("radio", { name: "All" }));
  await waitFor(() => expect(listedIds()).toEqual([2, 3, 1]));
  expect(location()).toHaveTextContent(/^\/tags$/);
});

test("empty lists say why", async () => {
  serve([rows()[0]]);
  renderTags("/tags?mapped=false");
  expect(await screen.findByText("Every tag is set up.")).toBeInTheDocument();
});

test("with no tags at all, it says how to get one", async () => {
  serve([]);
  renderTags();
  expect(
    await screen.findByText(
      "No tags seen yet. Boop a tag on a box to see it here.",
    ),
  ).toBeInTheDocument();
});

test("the drawer shows both sightings and notes a rewrite", async () => {
  serve();
  const { user } = renderTags();
  await user.click(await screen.findByRole("link", { name: /04:00:02/ }));

  const panel = within(await screen.findByRole("region", { name: "04:00:02" }));
  expect(
    panel.getByText("This tag was rewritten since it was first seen."),
  ).toBeInTheDocument();
  const sightings = within(panel.getByRole("region", { name: "Sightings" }));
  expect(sightings.getByText("old")).toBeInTheDocument();
  expect(sightings.getByText("kirby")).toBeInTheDocument();
  expect(sightings.getByText("Attic")).toBeInTheDocument();
  expect(sightings.getByText("gone-box")).toBeInTheDocument();
  expect(
    panel.getByText("No mapping uses this tag's slug yet."),
  ).toBeInTheDocument();
});

test("a tag that isn't a BoopBox tag can't be set up", async () => {
  serve();
  renderTags("/tags/3");
  const panel = within(await screen.findByRole("region", { name: "04:00:03" }));
  expect(
    panel.getByText(
      "Its slug isn't one BoopBox can use, so it can't be set up.",
    ),
  ).toBeInTheDocument();
  expect(panel.queryByRole("button", { name: "Set up" })).toBeNull();
});

test("Open mapping goes to the mapping's drawer", async () => {
  serve();
  const { user } = renderTags("/tags/1");
  const panel = within(await screen.findByRole("region", { name: "04:00:01" }));

  await user.click(panel.getByRole("button", { name: "Open mapping" }));

  expect(
    await screen.findByRole("region", { name: "Zelda songs" }),
  ).toBeInTheDocument();
  expect(location()).toHaveTextContent(/^\/mappings$/);
});

test("Set up creates a mapping with the slug and opens it, and tags refresh", async () => {
  serve();
  const { user, queryClient } = renderTags("/tags/2");
  const panel = within(await screen.findByRole("region", { name: "04:00:02" }));

  await user.click(panel.getByRole("button", { name: "Set up" }));
  const add = within(
    await screen.findByRole("dialog", { name: "Add mapping" }),
  );
  expect(add.getByRole("textbox", { name: /^Slug/ })).toHaveValue("kirby");
  await user.type(add.getByRole("textbox", { name: /^Name/ }), "Kirby");
  await user.click(add.getByRole("button", { name: "Add mapping" }));

  const drawer = within(await screen.findByRole("region", { name: "Kirby" }));
  expect(drawer.getByText("kirby")).toBeInTheDocument();
  expect(location()).toHaveTextContent(/^\/mappings$/);
  // Creating the mapping refetched the tags, which now find it.
  const lists = queryClient.getQueriesData<{
    items: { id: number; mapping: { name: string } | null }[];
  }>({ queryKey: [...queryKeys.tags.all, "list"] });
  expect(lists.length).toBeGreaterThan(0);
  for (const [, page] of lists) {
    expect(page?.items.find((tag) => tag.id === 2)?.mapping?.name).toBe(
      "Kirby",
    );
  }
});

test("Tags needs mappings.edit", async () => {
  server.use(meHandler(userFixture()));
  serve();
  renderTags("/tags");
  const nav = await screen.findByRole("navigation", { name: "Main" });
  expect(within(nav).queryByText("Tags")).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Tags" })).toBeNull();
});
