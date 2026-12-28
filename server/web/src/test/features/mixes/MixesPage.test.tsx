import { screen, waitFor, within } from "@testing-library/react";
import { http } from "msw";
import { expect, test } from "vitest";
import { App } from "../../../App";
import {
  createMixesStore,
  mixFixture,
  mixesHandlers,
  type MixesStore,
} from "../../handlers/mixes";
import { meHandler, userFixture } from "../../handlers/me";
import { LocationDisplay } from "../../LocationDisplay";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

function mixedStore() {
  return createMixesStore([
    mixFixture({
      id: 1,
      name: "Zelda",
      slug: "boop/zelda",
      entry_count: 3,
      updated_at: "2026-01-03T00:00:00.000Z",
    }),
    mixFixture({
      id: 2,
      name: "bedtime",
      slug: "bed",
      all_devices: false,
      entry_count: 0,
      play_order: "sequential",
      play_type: "all_repeat",
    }),
    mixFixture({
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
function serveMixes(store: MixesStore) {
  const queries: URLSearchParams[] = [];
  const posts: unknown[] = [];
  server.use(
    // Return nothing, so MSW falls through to the store's handlers.
    http.get("*/api/mixes", ({ request }) => {
      queries.push(new URL(request.url).searchParams);
    }),
    http.post("*/api/mixes", async ({ request }) => {
      posts.push(await request.clone().json());
    }),
    ...mixesHandlers(store),
  );
  return { queries, posts };
}

function renderMixes(route = "/mixes") {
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
    .filter((href) => href.startsWith("/mixes/"))
    .map((href) => Number(href.slice("/mixes/".length)));
}

async function openAdd(user: ReturnType<typeof renderMixes>["user"]) {
  await user.click(await screen.findByRole("button", { name: "Add mix" }));
  return within(await screen.findByRole("dialog", { name: "Add mix" }));
}

test("rows show the slug, entries, boxes, playback and health", async () => {
  serveMixes(mixedStore());
  renderMixes();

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
    "/mixes/3",
  );
});

test("names and slugs render as text", async () => {
  serveMixes(
    createMixesStore([mixFixture({ name: "<b>Not bold</b>", slug: "a/<i>" })]),
  );
  renderMixes();

  const row = await card("Not bold");
  expect(row.getByText("<b>Not bold</b>")).toBeInTheDocument();
  expect(row.getByText("a/<i>")).toBeInTheDocument();
  expect(document.querySelector("b, i")).toBeNull();
});

test("sorted by name by default, with the sort in the request", async () => {
  const { queries } = serveMixes(mixedStore());
  renderMixes();

  await card("Zelda");
  expect(listedIds()).toEqual([2, 3, 1]);
  expect(queries[0].get("sort")).toBe("name");
  expect(queries[0].get("order")).toBe("asc");
  expect(queries[0].has("search")).toBe(false);
  expect(queries[0].has("needs_attention")).toBe(false);
});

test("last changed sorts newest first", async () => {
  const { queries } = serveMixes(mixedStore());
  const { user } = renderMixes();
  await card("Zelda");

  await user.click(screen.getByRole("combobox", { name: "Sort by" }));
  await user.click(await screen.findByRole("option", { name: "Last changed" }));

  await waitFor(() => expect(listedIds()).toEqual([1, 3, 2]));
  expect(location()).toHaveTextContent(/^\/mixes\?sort=updated_at&order=desc$/);
  expect(queries.at(-1)?.get("sort")).toBe("updated_at");
});

test("search waits for a pause, then goes in the URL and the request", async () => {
  const { queries } = serveMixes(mixedStore());
  const { user } = renderMixes();
  await card("Zelda");
  const before = queries.length;

  await user.type(screen.getByRole("textbox", { name: "Search" }), " mar");

  expect(queries.length).toBe(before);
  await waitFor(() => expect(listedIds()).toEqual([3]));
  expect(location()).toHaveTextContent(/^\/mixes\?search=mar$/);
  expect(queries.at(-1)?.get("search")).toBe("mar");
  expect(queries.length).toBe(before + 1);

  await user.click(screen.getByRole("button", { name: "Clear search" }));

  await waitFor(() => expect(listedIds()).toEqual([2, 3, 1]));
  expect(location()).toHaveTextContent(/^\/mixes$/);
  expect(screen.getByRole("textbox", { name: "Search" })).toHaveValue("");
});

test("a search in the URL fills the box", async () => {
  const { queries } = serveMixes(mixedStore());
  renderMixes("/mixes?search=zel");

  await card("Zelda");
  expect(listedIds()).toEqual([1]);
  expect(screen.getByRole("textbox", { name: "Search" })).toHaveValue("zel");
  expect(queries[0].get("search")).toBe("zel");
});

test("the needs attention switch filters and goes in the URL", async () => {
  const { queries } = serveMixes(mixedStore());
  const { user } = renderMixes();
  await card("Zelda");

  const toggle = screen.getByRole("switch", { name: /Needs attention/ });
  expect(toggle).toHaveAccessibleDescription(/nothing to play/);
  await user.click(toggle);

  await waitFor(() => expect(listedIds()).toEqual([2, 3]));
  expect(location()).toHaveTextContent(/^\/mixes\?needs_attention=true$/);
  expect(queries.at(-1)?.get("needs_attention")).toBe("true");

  await user.click(toggle);

  await waitFor(() => expect(listedIds()).toEqual([2, 3, 1]));
  expect(location()).toHaveTextContent(/^\/mixes$/);
});

test("the empty list says what mixes are for", async () => {
  serveMixes(createMixesStore());
  renderMixes();
  expect(
    await screen.findByText(
      "No mixes yet. Add one to choose what a tag plays.",
    ),
  ).toBeInTheDocument();
});

test("a filter with no results says nothing matches", async () => {
  serveMixes(mixedStore());
  renderMixes("/mixes?search=nothing");
  expect(await screen.findByText("No mixes match.")).toBeInTheDocument();
});

// Views

const KID = { id: 2, display_name: "Kid" };
const SAM = { id: 3, display_name: "Sam" };

/** The owner's private 1 and public 2, Kid's public 3, Sam's public 4 and
 * private 5. */
function ownedStore(userId = 1) {
  const store = createMixesStore([
    mixFixture({ id: 1, name: "Owner private", slug: "o1" }),
    mixFixture({ id: 2, name: "Owner public", slug: "o2", public: true }),
    mixFixture({
      id: 3,
      name: "Kid public",
      slug: "k3",
      owner: KID,
      public: true,
    }),
    mixFixture({
      id: 4,
      name: "Sam public",
      slug: "s4",
      owner: SAM,
      public: true,
    }),
    mixFixture({ id: 5, name: "Sam private", slug: "s5", owner: SAM }),
  ]);
  store.userId = userId;
  return store;
}

function views() {
  return screen
    .getAllByRole("radio")
    .map((radio) => radio.getAttribute("value"));
}

test("the server owner sees Mine by default, and All", async () => {
  const { queries } = serveMixes(ownedStore());
  renderMixes();

  await card("Owner public");
  expect(listedIds()).toEqual([1, 2]);
  expect(queries.at(-1)?.get("show")).toBe("mine");
  expect(location()).toHaveTextContent(/^\/mixes$/);
  expect(views()).toEqual(["mine", "shared", "all"]);
  expect(screen.getByRole("radio", { name: "Mine" })).toBeChecked();
});

test("Mine shows the public badge and no owner", async () => {
  serveMixes(ownedStore());
  renderMixes();

  expect((await card("Owner public")).getByText("Public")).toBeInTheDocument();
  const own = await card("Owner private");
  expect(own.queryByText("Public")).toBeNull();
  expect(own.queryByText("Owner")).toBeNull();
});

test("Shared lists others' public mixes with their owner", async () => {
  const { queries } = serveMixes(ownedStore());
  const { user } = renderMixes();
  await card("Owner public");

  await user.click(screen.getByRole("radio", { name: "Shared" }));

  await waitFor(() => expect(listedIds()).toEqual([3, 4]));
  expect(queries.at(-1)?.get("show")).toBe("shared");
  expect(location()).toHaveTextContent(/^\/mixes\?show=shared$/);
  const kid = await card("Kid public");
  expect(kid.getByText("Kid")).toBeInTheDocument();
  expect(kid.queryByText("Public")).toBeNull();

  await user.click(screen.getByRole("radio", { name: "Mine" }));

  await waitFor(() => expect(listedIds()).toEqual([1, 2]));
  expect(location()).toHaveTextContent(/^\/mixes$/);
});

test("All lists every mix with owners and badges", async () => {
  const { queries } = serveMixes(ownedStore());
  renderMixes("/mixes?show=all");

  await card("Sam private");
  expect(listedIds()).toEqual([3, 1, 2, 5, 4]);
  expect(queries.at(-1)?.get("show")).toBe("all");
  expect((await card("Sam private")).getByText("Sam")).toBeInTheDocument();
  expect((await card("Sam public")).getByText("Public")).toBeInTheDocument();
});

test("sorting by owner goes in the request", async () => {
  const { queries } = serveMixes(ownedStore());
  const { user } = renderMixes("/mixes?show=all");
  await card("Sam private");

  await user.click(screen.getByRole("combobox", { name: "Sort by" }));
  await user.click(await screen.findByRole("option", { name: "Owner" }));

  await waitFor(() => expect(queries.at(-1)?.get("sort")).toBe("owner"));
  await waitFor(() => expect(listedIds()).toEqual([3, 1, 2, 4, 5]));
});

test("with mixes.edit a user sees Mine by default and no All", async () => {
  const { queries } = serveMixes(ownedStore(KID.id));
  server.use(meHandler(userFixture({ global: ["mixes.edit"] })));
  renderMixes("/mixes?show=all");

  await card("Kid public");
  expect(listedIds()).toEqual([3]);
  expect(queries.at(-1)?.get("show")).toBe("mine");
  expect(views()).toEqual(["mine", "shared"]);
  expect(screen.getByRole("button", { name: "Add mix" })).toBeInTheDocument();
});

test("without mixes.edit a user sees Shared by default and can't add", async () => {
  const { queries } = serveMixes(ownedStore(KID.id));
  server.use(meHandler(userFixture({ global: [] })));
  const { user } = renderMixes();

  await card("Sam public");
  expect(listedIds()).toEqual([2, 4]);
  expect(queries.at(-1)?.get("show")).toBe("shared");
  expect(screen.getByRole("radio", { name: "Shared" })).toBeChecked();
  expect(screen.queryByRole("button", { name: "Add mix" })).toBeNull();
  const nav = screen.getByRole("navigation", { name: "Main" });
  expect(within(nav).getByText("Mixes")).toBeInTheDocument();

  await user.click(screen.getByRole("radio", { name: "Mine" }));

  await waitFor(() =>
    expect(location()).toHaveTextContent(/^\/mixes\?show=mine$/),
  );
  await waitFor(() => expect(listedIds()).toEqual([3]));
});

test("a row duplicates your own mix and opens the copy", async () => {
  const store = ownedStore();
  serveMixes(store);
  const { user } = renderMixes();
  await card("Owner public");

  await user.click(
    screen.getByRole("button", { name: "Duplicate Owner private" }),
  );

  expect(
    await screen.findByText("Duplicated. Write it to a tag to play it."),
  ).toBeInTheDocument();
  expect(store.copies).toEqual([1]);
  expect(
    await screen.findByRole("region", { name: "Owner private copy" }),
  ).toBeInTheDocument();
});

test("a shared row says Copy", async () => {
  const store = ownedStore();
  serveMixes(store);
  const { user } = renderMixes("/mixes?show=shared");
  await card("Kid public");

  await user.click(screen.getByRole("button", { name: "Copy Kid public" }));

  expect(
    await screen.findByText("Copied. Write it to a tag to play it."),
  ).toBeInTheDocument();
  expect(store.copies).toEqual([3]);
});

test("rows have no copy action without mixes.edit", async () => {
  serveMixes(ownedStore(KID.id));
  server.use(meHandler(userFixture({ global: [] })));
  renderMixes();

  await card("Sam public");
  expect(screen.queryByRole("button", { name: /^Copy / })).toBeNull();
});

test.each([
  ["mine", "No mixes yet. Add one to choose what a tag plays."],
  ["shared", "No one has shared a mix yet."],
  ["all", "No mixes yet."],
])("an empty %s view says so", async (show, text) => {
  serveMixes(createMixesStore());
  renderMixes(`/mixes?show=${show}`);
  expect(await screen.findByText(text)).toBeInTheDocument();
});

test("an empty Mine without mixes.edit says you have none", async () => {
  serveMixes(createMixesStore());
  server.use(meHandler(userFixture({ global: [] })));
  renderMixes("/mixes?show=mine");
  expect(await screen.findByText("You have no mixes.")).toBeInTheDocument();
});

test("a row opens the mix in the panel", async () => {
  serveMixes(mixedStore());
  const { user } = renderMixes();

  await user.click(await screen.findByRole("link", { name: /Mario/ }));

  const panel = within(await screen.findByRole("region", { name: "Mario" }));
  expect(panel.getByText("mario")).toBeInTheDocument();
  expect(location()).toHaveTextContent(/^\/mixes$/);
});

test("/mixes/:id opens that mix in the panel", async () => {
  serveMixes(mixedStore());
  renderMixes("/mixes/2");

  expect(
    await screen.findByRole("region", { name: "bedtime" }),
  ).toBeInTheDocument();
  expect(location()).toHaveTextContent(/^\/mixes$/);
});

test("adding without a slug lets the server make one, then opens it", async () => {
  const store = mixedStore();
  const { posts } = serveMixes(store);
  const { user } = renderMixes();
  const dialog = await openAdd(user);

  expect(dialog.getByLabelText(/^Slug/)).toHaveAccessibleDescription(
    /Leave it blank to make one from the name/,
  );
  await user.type(dialog.getByLabelText(/^Name/), "  Song of Storms ");
  await user.click(dialog.getByRole("button", { name: "Add mix" }));

  const panel = within(
    await screen.findByRole("region", { name: "Song of Storms" }),
  );
  expect(panel.getByText("song-of-storms")).toBeInTheDocument();
  expect(posts).toEqual([{ name: "Song of Storms", slug: null }]);
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Add mix" }),
    ).not.toBeInTheDocument(),
  );
  await card("Song of Storms");
});

test("the slug placeholder follows the name until a slug is typed", async () => {
  serveMixes(mixedStore());
  const { user } = renderMixes();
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
  const { posts } = serveMixes(mixedStore());
  const { user } = renderMixes();
  const dialog = await openAdd(user);

  await user.type(dialog.getByLabelText(/^Name/), "Ocarina");
  await user.type(dialog.getByLabelText(/^Slug/), " Boop/Ocarina ");
  await user.click(dialog.getByRole("button", { name: "Add mix" }));

  expect(
    await screen.findByRole("region", { name: "Ocarina" }),
  ).toBeInTheDocument();
  expect(posts).toEqual([{ name: "Ocarina", slug: "boop/ocarina" }]);
});

test("a taken slug lands on the slug field", async () => {
  const { posts } = serveMixes(mixedStore());
  const { user } = renderMixes();
  const dialog = await openAdd(user);

  await user.type(dialog.getByLabelText(/^Name/), "Another");
  await user.type(dialog.getByLabelText(/^Slug/), "boop/zelda");
  await user.click(dialog.getByRole("button", { name: "Add mix" }));

  expect(
    await dialog.findByText("Another mix already uses that slug."),
  ).toBeInTheDocument();
  expect(posts).toHaveLength(1);
  expect(screen.getByRole("dialog", { name: "Add mix" })).toBeVisible();
});

test("the form checks fields before sending", async () => {
  const { posts } = serveMixes(mixedStore());
  const { user } = renderMixes();
  const dialog = await openAdd(user);

  await user.type(dialog.getByLabelText(/^Slug/), "boop zelda");
  await user.click(dialog.getByRole("button", { name: "Add mix" }));

  expect(
    await dialog.findByText("Use 1 to 100 characters."),
  ).toBeInTheDocument();
  expect(
    dialog.getByText("Use only letters a-z, numbers, /, _ and -."),
  ).toBeInTheDocument();

  await user.clear(dialog.getByLabelText(/^Slug/));
  await user.type(dialog.getByLabelText(/^Slug/), "x".repeat(129));
  await user.click(dialog.getByRole("button", { name: "Add mix" }));

  expect(
    await dialog.findByText("Use at most 128 characters."),
  ).toBeInTheDocument();
  expect(posts).toEqual([]);
});

test("cancelling drops what was typed", async () => {
  serveMixes(mixedStore());
  const { user } = renderMixes();
  let dialog = await openAdd(user);
  await user.type(dialog.getByLabelText(/^Name/), "Draft");
  await user.click(dialog.getByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Add mix" }),
    ).not.toBeInTheDocument(),
  );

  dialog = await openAdd(user);
  expect(dialog.getByLabelText(/^Name/)).toHaveValue("");
});
