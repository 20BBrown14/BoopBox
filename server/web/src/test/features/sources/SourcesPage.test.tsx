import type { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { expect, test } from "vitest";
import { App } from "../../../App";
import { meHandler, userFixture } from "../../handlers/me";
import {
  createSourcesStore,
  sourceFixture,
  sourcesHandlers,
  type SourcesStore,
} from "../../handlers/sources";
import { LocationDisplay } from "../../LocationDisplay";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

const API_KEY = "jf-api-key-0123456789abcdef";

function mixedStore() {
  return createSourcesStore([
    sourceFixture({ id: 1, name: "living room" }),
    sourceFixture({
      id: 2,
      name: "Attic",
      base_url: "http://attic:8096",
      enabled: false,
      secret_set: false,
    }),
  ]);
}

/** Records each list request's query string and each create's body. */
function serveSources(store: SourcesStore) {
  const queries: URLSearchParams[] = [];
  const posts: unknown[] = [];
  server.use(
    // Return nothing, so MSW falls through to the store's handlers.
    http.get("*/api/sources", ({ request }) => {
      queries.push(new URL(request.url).searchParams);
    }),
    http.post("*/api/sources", async ({ request }) => {
      posts.push(await request.clone().json());
    }),
    ...sourcesHandlers(store),
  );
  return { queries, posts };
}

function renderSources(route = "/sources") {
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
    .getAllByRole("link")
    .map((link) => link.getAttribute("href") ?? "")
    .filter((href) => href.startsWith("/sources/"))
    .map((href) => Number(href.slice("/sources/".length)));
}

function cacheText(client: QueryClient) {
  return JSON.stringify([
    client
      .getQueryCache()
      .getAll()
      .map((query) => query.state),
    client
      .getMutationCache()
      .getAll()
      .map((mutation) => mutation.state),
  ]);
}

async function openAdd(user: ReturnType<typeof renderSources>["user"]) {
  await user.click(await screen.findByRole("button", { name: "Add source" }));
  const dialog = within(
    await screen.findByRole("dialog", { name: "Add source" }),
  );
  await dialog.findByLabelText(/API key/);
  return dialog;
}

test("rows show the name, type, URL and status badges", async () => {
  serveSources(mixedStore());
  renderSources();

  const living = await card("living room");
  expect(living.getByText("Jellyfin")).toBeInTheDocument();
  expect(living.getByText("http://jellyfin.local:8096")).toBeInTheDocument();
  expect(living.queryByText("Disabled")).not.toBeInTheDocument();
  expect(living.queryByText("No credential")).not.toBeInTheDocument();

  const attic = await card("Attic");
  expect(attic.getByText("Disabled")).toBeInTheDocument();
  expect(attic.getByText("No credential")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Attic/ })).toHaveAttribute(
    "href",
    "/sources/2",
  );
});

test("sorted by name by default, with the sort in the request", async () => {
  const { queries } = serveSources(mixedStore());
  renderSources();

  await card("Attic");
  expect(listedIds()).toEqual([2, 1]);
  expect(queries[0].get("sort")).toBe("name");
  expect(queries[0].get("order")).toBe("asc");
  expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue("Name");
});

test("the sort can change and goes in the URL", async () => {
  const { queries } = serveSources(mixedStore());
  const { user } = renderSources();
  await card("Attic");

  await user.click(screen.getByRole("button", { name: "Ascending" }));

  await waitFor(() => expect(listedIds()).toEqual([1, 2]));
  expect(location()).toHaveTextContent(/^\/sources\?order=desc$/);
  expect(queries.at(-1)?.get("order")).toBe("desc");
});

test("the empty list says what sources are for", async () => {
  serveSources(createSourcesStore());
  renderSources();
  expect(
    await screen.findByText(
      "No media sources yet. Add one so mappings have something to play.",
    ),
  ).toBeInTheDocument();
});

test("without sources.manage the nav item and the page are hidden", async () => {
  // No sources handlers: a list request would fail the test.
  server.use(meHandler(userFixture({ global: ["mappings.edit"] })));
  renderSources();

  expect(
    await screen.findByRole("heading", { level: 1, name: "No permission" }),
  ).toBeInTheDocument();
  const nav = screen.getByRole("navigation", { name: "Main" });
  expect(within(nav).queryByText("Sources")).not.toBeInTheDocument();
});

test("with sources.manage the nav item shows", async () => {
  serveSources(mixedStore());
  server.use(meHandler(userFixture({ global: ["sources.manage"] })));
  renderSources();

  await card("Attic");
  const nav = screen.getByRole("navigation", { name: "Main" });
  expect(within(nav).getByText("Sources")).toBeInTheDocument();
});

test("/sources/:id opens that source in the panel", async () => {
  serveSources(mixedStore());
  renderSources("/sources/2");

  expect(
    await screen.findByRole("region", { name: "Attic" }),
  ).toBeInTheDocument();
  expect(location()).toHaveTextContent(/^\/sources$/);
});

test("the add form is built from the type's metadata", async () => {
  serveSources(mixedStore());
  const { user } = renderSources();
  const dialog = await openAdd(user);

  expect(dialog.getByRole("combobox", { name: /^Type/ })).toHaveValue(
    "Jellyfin",
  );
  expect(dialog.getByLabelText(/API key/)).toBeRequired();
  expect(dialog.getByLabelText(/API key/)).toHaveAttribute("type", "password");
  const userId = dialog.getByRole("textbox", { name: "User id" });
  expect(userId).toBeRequired();
  expect(userId).toHaveAccessibleDescription(
    /pick an administrator or a user with access to all the media/,
  );
});

test("adding sends the cleaned form, opens the source and forgets the key", async () => {
  const store = mixedStore();
  const { posts } = serveSources(store);
  const { user, queryClient } = renderSources();
  const dialog = await openAdd(user);

  await user.type(dialog.getByLabelText(/^Name/), "  Den ");
  await user.type(dialog.getByLabelText(/Server URL/), "http://den:8096/");
  await user.type(dialog.getByLabelText(/API key/), API_KEY);
  await user.type(dialog.getByRole("textbox", { name: "User id" }), " u1 ");
  await user.click(dialog.getByRole("button", { name: "Add source" }));

  expect(
    await screen.findByRole("region", { name: "Den" }),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Add source" }),
    ).not.toBeInTheDocument(),
  );
  expect(posts).toEqual([
    {
      type: "jellyfin",
      name: "Den",
      base_url: "http://den:8096/",
      settings: { user_id: "u1" },
      secret: API_KEY,
    },
  ]);
  expect(store.secrets[3]).toBe(API_KEY);
  expect(cacheText(queryClient)).not.toContain(API_KEY);
});

test("the form checks fields before sending", async () => {
  const { posts } = serveSources(mixedStore());
  const { user } = renderSources();
  const dialog = await openAdd(user);

  await user.type(
    dialog.getByRole("textbox", { name: "User id" }),
    "x".repeat(65),
  );
  await user.click(dialog.getByRole("button", { name: "Add source" }));

  expect(
    await dialog.findByText("Use 1 to 64 characters."),
  ).toBeInTheDocument();
  expect(dialog.getByText("Enter the server's URL.")).toBeInTheDocument();
  expect(dialog.getByText("Enter the credential.")).toBeInTheDocument();
  expect(dialog.getByText("Use at most 64 characters.")).toBeInTheDocument();
  expect(posts).toEqual([]);
});

test.each([
  [
    "Living Room",
    "http://new",
    /^Name/,
    "Another source already has that name.",
  ],
  [
    "New",
    "http://jellyfin.local:8096",
    /Server URL/,
    "Another source of this type already uses that URL.",
  ],
])("a conflict on %s lands on its field", async (name, url, label, message) => {
  serveSources(mixedStore());
  const { user } = renderSources();
  const dialog = await openAdd(user);

  await user.type(dialog.getByLabelText(/^Name/), name);
  await user.type(dialog.getByLabelText(/Server URL/), url);
  await user.type(dialog.getByLabelText(/API key/), API_KEY);
  await user.type(dialog.getByRole("textbox", { name: "User id" }), "u1");
  await user.click(dialog.getByRole("button", { name: "Add source" }));

  expect(await dialog.findByText(message)).toBeInTheDocument();
  expect(dialog.getByLabelText(label)).toHaveAttribute("aria-invalid", "true");
});

test("a server error on a setting lands on that setting", async () => {
  serveSources(mixedStore());
  server.use(
    http.post("*/api/sources", () =>
      HttpResponse.json(
        {
          code: "invalid_request",
          message: "must not contain line breaks or control characters",
          field: "settings.user_id",
        },
        { status: 422 },
      ),
    ),
  );
  const { user } = renderSources();
  const dialog = await openAdd(user);

  await user.type(dialog.getByLabelText(/^Name/), "Den");
  await user.type(dialog.getByLabelText(/Server URL/), "http://den");
  await user.type(dialog.getByLabelText(/API key/), API_KEY);
  await user.type(dialog.getByRole("textbox", { name: "User id" }), "u1");
  await user.click(dialog.getByRole("button", { name: "Add source" }));

  expect(
    await dialog.findByText(
      "must not contain line breaks or control characters",
    ),
  ).toBeInTheDocument();
  expect(dialog.getByRole("textbox", { name: "User id" })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
});

test("cancelling drops what was typed", async () => {
  serveSources(mixedStore());
  const { user } = renderSources();
  let dialog = await openAdd(user);
  await user.type(dialog.getByLabelText(/API key/), API_KEY);
  await user.click(dialog.getByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Add source" }),
    ).not.toBeInTheDocument(),
  );

  dialog = await openAdd(user);
  expect(dialog.getByLabelText(/API key/)).toHaveValue("");
});
