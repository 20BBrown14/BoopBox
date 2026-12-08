import { screen, waitFor, within } from "@testing-library/react";
import { http } from "msw";
import { expect, test } from "vitest";
import { App } from "../../../App";
import {
  createMappingsStore,
  mappingFixture,
  mappingsHandlers,
  type MappingsStore,
} from "../../handlers/mappings";
import { meHandler, userFixture } from "../../handlers/me";
import { LocationDisplay } from "../../LocationDisplay";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

function mixedStore() {
  return createMappingsStore([
    mappingFixture({
      id: 1,
      name: "Zelda",
      slug: "boop/zelda",
      entry_count: 3,
      updated_at: "2026-01-03T00:00:00.000Z",
    }),
    mappingFixture({
      id: 2,
      name: "bedtime",
      slug: "bed",
      all_devices: false,
      entry_count: 0,
      play_order: "sequential",
      play_type: "all_repeat",
    }),
    mappingFixture({
      id: 3,
      name: "Mario",
      slug: "mario",
      all_devices: false,
      device_count: 2,
      entry_count: 4,
      missing_count: 1,
      unusable_count: 2,
      play_type: "all",
      updated_at: "2026-01-02T00:00:00.000Z",
    }),
  ]);
}

/** Records each list request's query string and each create's body. */
function serveMappings(store: MappingsStore) {
  const queries: URLSearchParams[] = [];
  const posts: unknown[] = [];
  server.use(
    // Return nothing, so MSW falls through to the store's handlers.
    http.get("*/api/mappings", ({ request }) => {
      queries.push(new URL(request.url).searchParams);
    }),
    http.post("*/api/mappings", async ({ request }) => {
      posts.push(await request.clone().json());
    }),
    ...mappingsHandlers(store),
  );
  return { queries, posts };
}

function renderMappings(route = "/mappings") {
  return renderWithProviders(
    <>
      <App />
      <LocationDisplay />
    </>,
    { route },
  );
}

const location = () => screen.getByTestId("location");

async function card(name: string) {
  return within(await screen.findByRole("link", { name: new RegExp(name) }));
}

function listedIds() {
  return screen
    .queryAllByRole("link")
    .map((link) => link.getAttribute("href") ?? "")
    .filter((href) => href.startsWith("/mappings/"))
    .map((href) => Number(href.slice("/mappings/".length)));
}

async function openAdd(user: ReturnType<typeof renderMappings>["user"]) {
  await user.click(await screen.findByRole("button", { name: "Add mapping" }));
  return within(await screen.findByRole("dialog", { name: "Add mapping" }));
}

test("rows show the slug, entries, boxes, playback and health", async () => {
  serveMappings(mixedStore());
  renderMappings();

  const zelda = await card("Zelda");
  expect(zelda.getByText("boop/zelda")).toBeInTheDocument();
  expect(zelda.getByText("3")).toBeInTheDocument();
  expect(zelda.getByText("All boxes")).toBeInTheDocument();
  expect(zelda.getByText("Random · One")).toBeInTheDocument();
  expect(zelda.queryByText(/missing|Nothing|unavailable/)).toBeNull();

  const bedtime = await card("bedtime");
  expect(bedtime.getByText("No boxes")).toBeInTheDocument();
  expect(bedtime.getByText("Sequential · All, repeat")).toBeInTheDocument();
  expect(bedtime.getByText("Nothing to play")).toBeInTheDocument();

  const mario = await card("Mario");
  expect(mario.getByText("2 boxes")).toBeInTheDocument();
  expect(mario.getByText("Random · All")).toBeInTheDocument();
  expect(mario.getByText("1 missing")).toBeInTheDocument();
  expect(mario.getByText("2 on unavailable sources")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Mario/ })).toHaveAttribute(
    "href",
    "/mappings/3",
  );
});

test("names and slugs render as text", async () => {
  serveMappings(
    createMappingsStore([
      mappingFixture({ name: "<b>Not bold</b>", slug: "a/<i>" }),
    ]),
  );
  renderMappings();

  const row = await card("Not bold");
  expect(row.getByText("<b>Not bold</b>")).toBeInTheDocument();
  expect(row.getByText("a/<i>")).toBeInTheDocument();
  expect(document.querySelector("b, i")).toBeNull();
});

test("sorted by name by default, with the sort in the request", async () => {
  const { queries } = serveMappings(mixedStore());
  renderMappings();

  await card("Zelda");
  expect(listedIds()).toEqual([2, 3, 1]);
  expect(queries[0].get("sort")).toBe("name");
  expect(queries[0].get("order")).toBe("asc");
  expect(queries[0].has("search")).toBe(false);
  expect(queries[0].has("needs_attention")).toBe(false);
});

test("last changed sorts newest first", async () => {
  const { queries } = serveMappings(mixedStore());
  const { user } = renderMappings();
  await card("Zelda");

  await user.click(screen.getByRole("combobox", { name: "Sort by" }));
  await user.click(await screen.findByRole("option", { name: "Last changed" }));

  await waitFor(() => expect(listedIds()).toEqual([1, 3, 2]));
  expect(location()).toHaveTextContent(
    /^\/mappings\?sort=updated_at&order=desc$/,
  );
  expect(queries.at(-1)?.get("sort")).toBe("updated_at");
});

test("search waits for a pause, then goes in the URL and the request", async () => {
  const { queries } = serveMappings(mixedStore());
  const { user } = renderMappings();
  await card("Zelda");
  const before = queries.length;

  await user.type(screen.getByRole("textbox", { name: "Search" }), " mar");

  expect(queries.length).toBe(before);
  await waitFor(() => expect(listedIds()).toEqual([3]));
  expect(location()).toHaveTextContent(/^\/mappings\?search=mar$/);
  expect(queries.at(-1)?.get("search")).toBe("mar");
  expect(queries.length).toBe(before + 1);

  await user.click(screen.getByRole("button", { name: "Clear search" }));

  await waitFor(() => expect(listedIds()).toEqual([2, 3, 1]));
  expect(location()).toHaveTextContent(/^\/mappings$/);
  expect(screen.getByRole("textbox", { name: "Search" })).toHaveValue("");
});

test("a search in the URL fills the box", async () => {
  const { queries } = serveMappings(mixedStore());
  renderMappings("/mappings?search=zel");

  await card("Zelda");
  expect(listedIds()).toEqual([1]);
  expect(screen.getByRole("textbox", { name: "Search" })).toHaveValue("zel");
  expect(queries[0].get("search")).toBe("zel");
});

test("the needs attention switch filters and goes in the URL", async () => {
  const { queries } = serveMappings(mixedStore());
  const { user } = renderMappings();
  await card("Zelda");

  const toggle = screen.getByRole("switch", { name: /Needs attention/ });
  expect(toggle).toHaveAccessibleDescription(/nothing to play/);
  await user.click(toggle);

  await waitFor(() => expect(listedIds()).toEqual([2, 3]));
  expect(location()).toHaveTextContent(/^\/mappings\?needs_attention=true$/);
  expect(queries.at(-1)?.get("needs_attention")).toBe("true");

  await user.click(toggle);

  await waitFor(() => expect(listedIds()).toEqual([2, 3, 1]));
  expect(location()).toHaveTextContent(/^\/mappings$/);
});

test("the empty list says what mappings are for", async () => {
  serveMappings(createMappingsStore());
  renderMappings();
  expect(
    await screen.findByText(
      "No mappings yet. Add one to choose what a tag plays.",
    ),
  ).toBeInTheDocument();
});

test("a filter with no results says nothing matches", async () => {
  serveMappings(mixedStore());
  renderMappings("/mappings?search=nothing");
  expect(await screen.findByText("No mappings match.")).toBeInTheDocument();
});

test("without mappings.edit the nav item and the page are hidden", async () => {
  // No mappings handlers: a list request would fail the test.
  server.use(meHandler(userFixture({ global: ["sources.manage"] })));
  renderMappings();

  expect(
    await screen.findByRole("heading", { level: 1, name: "No permission" }),
  ).toBeInTheDocument();
  const nav = screen.getByRole("navigation", { name: "Main" });
  expect(within(nav).queryByText("Mappings")).not.toBeInTheDocument();
});

test("with mappings.edit the nav item shows", async () => {
  serveMappings(mixedStore());
  server.use(meHandler(userFixture({ global: ["mappings.edit"] })));
  renderMappings();

  await card("Zelda");
  const nav = screen.getByRole("navigation", { name: "Main" });
  expect(within(nav).getByText("Mappings")).toBeInTheDocument();
});

test("a row opens the mapping in the panel", async () => {
  serveMappings(mixedStore());
  const { user } = renderMappings();

  await user.click(await screen.findByRole("link", { name: /Mario/ }));

  const panel = within(await screen.findByRole("region", { name: "Mario" }));
  expect(panel.getByText("mario")).toBeInTheDocument();
  expect(location()).toHaveTextContent(/^\/mappings$/);
});

test("/mappings/:id opens that mapping in the panel", async () => {
  serveMappings(mixedStore());
  renderMappings("/mappings/2");

  expect(
    await screen.findByRole("region", { name: "bedtime" }),
  ).toBeInTheDocument();
  expect(location()).toHaveTextContent(/^\/mappings$/);
});

test("adding without a slug lets the server make one, then opens it", async () => {
  const store = mixedStore();
  const { posts } = serveMappings(store);
  const { user } = renderMappings();
  const dialog = await openAdd(user);

  expect(dialog.getByLabelText(/^Slug/)).toHaveAccessibleDescription(
    /Leave it blank to make one from the name/,
  );
  await user.type(dialog.getByLabelText(/^Name/), "  Song of Storms ");
  await user.click(dialog.getByRole("button", { name: "Add mapping" }));

  const panel = within(
    await screen.findByRole("region", { name: "Song of Storms" }),
  );
  expect(panel.getByText("song-of-storms")).toBeInTheDocument();
  expect(posts).toEqual([{ name: "Song of Storms", slug: null }]);
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Add mapping" }),
    ).not.toBeInTheDocument(),
  );
  await card("Song of Storms");
});

test("the slug placeholder follows the name until a slug is typed", async () => {
  serveMappings(mixedStore());
  const { user } = renderMappings();
  const dialog = await openAdd(user);
  const slug = dialog.getByLabelText(/^Slug/);
  expect(slug).not.toHaveAttribute("placeholder");

  await user.type(dialog.getByLabelText(/^Name/), "Pokémon Café!");
  expect(slug).toHaveAttribute("placeholder", "pokemon-cafe");
  expect(slug).toHaveValue("");

  await user.type(slug, "own");
  expect(slug).toHaveValue("own");

  await user.clear(slug);
  expect(slug).toHaveValue("");
  expect(slug).toHaveAttribute("placeholder", "pokemon-cafe");

  await user.clear(dialog.getByLabelText(/^Name/));
  expect(slug).not.toHaveAttribute("placeholder");
});

test("a given slug is sent trimmed and lowercase", async () => {
  const { posts } = serveMappings(mixedStore());
  const { user } = renderMappings();
  const dialog = await openAdd(user);

  await user.type(dialog.getByLabelText(/^Name/), "Ocarina");
  await user.type(dialog.getByLabelText(/^Slug/), " Boop/Ocarina ");
  await user.click(dialog.getByRole("button", { name: "Add mapping" }));

  expect(
    await screen.findByRole("region", { name: "Ocarina" }),
  ).toBeInTheDocument();
  expect(posts).toEqual([{ name: "Ocarina", slug: "boop/ocarina" }]);
});

test("a taken slug lands on the slug field", async () => {
  const { posts } = serveMappings(mixedStore());
  const { user } = renderMappings();
  const dialog = await openAdd(user);

  await user.type(dialog.getByLabelText(/^Name/), "Another");
  await user.type(dialog.getByLabelText(/^Slug/), "boop/zelda");
  await user.click(dialog.getByRole("button", { name: "Add mapping" }));

  expect(
    await dialog.findByText("Another mapping already uses that slug."),
  ).toBeInTheDocument();
  expect(posts).toHaveLength(1);
  expect(screen.getByRole("dialog", { name: "Add mapping" })).toBeVisible();
});

test("the form checks fields before sending", async () => {
  const { posts } = serveMappings(mixedStore());
  const { user } = renderMappings();
  const dialog = await openAdd(user);

  await user.type(dialog.getByLabelText(/^Slug/), "boop zelda");
  await user.click(dialog.getByRole("button", { name: "Add mapping" }));

  expect(
    await dialog.findByText("Use 1 to 100 characters."),
  ).toBeInTheDocument();
  expect(
    dialog.getByText("Use only letters a-z, numbers, /, _ and -."),
  ).toBeInTheDocument();

  await user.clear(dialog.getByLabelText(/^Slug/));
  await user.type(dialog.getByLabelText(/^Slug/), "x".repeat(129));
  await user.click(dialog.getByRole("button", { name: "Add mapping" }));

  expect(
    await dialog.findByText("Use at most 128 characters."),
  ).toBeInTheDocument();
  expect(posts).toEqual([]);
});

test("cancelling drops what was typed", async () => {
  serveMappings(mixedStore());
  const { user } = renderMappings();
  let dialog = await openAdd(user);
  await user.type(dialog.getByLabelText(/^Name/), "Draft");
  await user.click(dialog.getByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Add mapping" }),
    ).not.toBeInTheDocument(),
  );

  dialog = await openAdd(user);
  expect(dialog.getByLabelText(/^Name/)).toHaveValue("");
});
