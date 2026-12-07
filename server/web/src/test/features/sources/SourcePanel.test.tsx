import { notifications } from "@mantine/notifications";
import type { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { http } from "msw";
import { afterEach, beforeEach, expect, test } from "vitest";
import { App } from "../../../App";
import {
  createSourcesStore,
  seedFixture,
  sourceFixture,
  sourcesHandlers,
  type SourcesStore,
} from "../../handlers/sources";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

const NEW_KEY = "jf-new-api-key-0123456789";

let store: SourcesStore;
let writes: string[];

beforeEach(() => {
  store = createSourcesStore([
    sourceFixture({ settings: { user_id: "u1" }, entry_count: 3 }),
    sourceFixture({
      id: 2,
      name: "Attic",
      base_url: "http://attic:8096",
      enabled: false,
      entry_count: 1,
    }),
  ]);
  writes = [];
  server.use(
    // Return nothing, so MSW falls through to the store's handlers.
    http.all("*/api/sources/:id/*", async ({ request }) => {
      const body = request.method === "PUT" ? await request.clone().text() : "";
      writes.push(
        `${request.method} ${new URL(request.url).pathname} ${body}`.trim(),
      );
    }),
    http.all("*/api/sources/:id", async ({ request, params }) => {
      if (request.method === "GET") return;
      const body =
        request.method === "PATCH" ? await request.clone().text() : "";
      writes.push(`${request.method} ${String(params.id)} ${body}`.trim());
    }),
    ...sourcesHandlers(store),
  );
});

afterEach(() => {
  notifications.clean();
});

async function openSource(name: string) {
  const view = renderWithProviders(<App />, { route: "/sources" });
  await view.user.click(
    await screen.findByRole("link", { name: new RegExp(name) }),
  );
  const panel = within(await screen.findByRole("region", { name }));
  const section = (title: string) =>
    within(panel.getByRole("region", { name: title }));
  return { ...view, panel, section };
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

test("details show the type, URL and entry count", async () => {
  const { section } = await openSource("Home");
  const details = section("Details");
  expect(details.getByText("Jellyfin")).toBeInTheDocument();
  expect(details.getByText("http://jellyfin.local:8096")).toBeInTheDocument();
  expect(details.getByText("3")).toBeInTheDocument();
  expect(details.getAllByRole("time")).toHaveLength(2);
});

test("editing sends only what changed", async () => {
  const { user, section } = await openSource("Home");
  const edit = section("Settings");
  const save = edit.getByRole("button", { name: "Save" });
  expect(save).toBeDisabled();

  const name = edit.getByLabelText(/^Name/);
  await user.clear(name);
  await user.type(name, "Living room");
  const userId = edit.getByRole("textbox", { name: "User id" });
  await user.clear(userId);
  await user.type(userId, "u2");
  expect(edit.queryByLabelText(/API key/)).not.toBeInTheDocument();
  await user.click(save);

  expect(await screen.findByText("Saved.")).toBeInTheDocument();
  expect(writes).toEqual([
    'PATCH 1 {"name":"Living room","settings":{"user_id":"u2"}}',
  ]);
  expect(
    await screen.findByRole("region", { name: "Living room" }),
  ).toBeInTheDocument();
});

test("the same URL written differently isn't a change", async () => {
  const { user, section } = await openSource("Home");
  const edit = section("Settings");
  const url = edit.getByLabelText(/Server URL/);
  await user.clear(url);
  await user.type(url, "HTTP://JellyFin.local:8096/");

  expect(edit.queryByLabelText(/API key/)).not.toBeInTheDocument();
  expect(edit.getByRole("button", { name: "Save" })).toBeDisabled();
});

test("a new URL asks for the credential again and sends both", async () => {
  const { user, section, queryClient } = await openSource("Home");
  const edit = section("Settings");
  const url = edit.getByLabelText(/Server URL/);
  await user.clear(url);
  await user.type(url, "https://jf.example");

  const key = await edit.findByLabelText(/API key/);
  expect(key).toHaveAccessibleDescription(/never sends the saved credential/);
  await user.click(edit.getByRole("button", { name: "Save" }));
  expect(await edit.findByText("Enter the credential.")).toBeInTheDocument();
  expect(writes).toEqual([]);

  await user.type(key, NEW_KEY);
  await user.click(edit.getByRole("button", { name: "Save" }));

  expect(await screen.findByText("Saved.")).toBeInTheDocument();
  expect(writes).toEqual([
    `PATCH 1 {"base_url":"https://jf.example","secret":"${NEW_KEY}"}`,
  ]);
  expect(store.secrets[1]).toBe(NEW_KEY);
  await waitFor(() =>
    expect(section("Details").getByText("https://jf.example")).toBeVisible(),
  );
  expect(cacheText(queryClient)).not.toContain(NEW_KEY);
});

test("replacing the credential sends it and forgets it", async () => {
  const { user, section, queryClient } = await openSource("Home");
  const credential = section("Credential");
  expect(credential.getByText("Set")).toBeInTheDocument();

  await user.click(
    credential.getByRole("button", { name: "Replace credential" }),
  );
  const dialog = within(
    await screen.findByRole("dialog", {
      name: "Replace the credential for Home",
    }),
  );
  await user.type(dialog.getByLabelText(/API key/), ` ${NEW_KEY} `);
  await user.click(dialog.getByRole("button", { name: "Save credential" }));

  expect(await screen.findByText("Credential replaced.")).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(writes).toEqual([`PUT /api/sources/1/secret {"secret":"${NEW_KEY}"}`]);
  expect(cacheText(queryClient)).not.toContain(NEW_KEY);
});

test("a blank credential isn't sent", async () => {
  const { user, section } = await openSource("Home");
  await user.click(
    section("Credential").getByRole("button", { name: "Replace credential" }),
  );
  const dialog = within(await screen.findByRole("dialog"));
  await user.click(dialog.getByRole("button", { name: "Save credential" }));

  expect(await dialog.findByText("Enter the credential.")).toBeInTheDocument();
  expect(writes).toEqual([]);
});

test("checking shows success", async () => {
  const { user, section } = await openSource("Home");
  const connection = section("Connection");
  await user.click(
    connection.getByRole("button", { name: "Check connection" }),
  );

  expect(
    await connection.findByText(
      "Connected. The server answered and accepted the credential.",
    ),
  ).toBeInTheDocument();
  expect(writes).toEqual(["POST /api/sources/1/check"]);
});

test("checking shows the translated failure", async () => {
  store.checkResult = { ok: false, code: "source_unavailable" };
  const { user, section } = await openSource("Attic");
  const connection = section("Connection");
  await user.click(
    connection.getByRole("button", { name: "Check connection" }),
  );

  expect(
    await connection.findByText(/Couldn't use the server/),
  ).toBeInTheDocument();
});

test("disabling confirms with the entry count; enabling doesn't", async () => {
  const { user, section } = await openSource("Home");
  const status = section("Status");
  const enabled = status.getByRole("switch", { name: /Enabled/ });
  expect(enabled).toHaveAccessibleDescription(/boops skip the entries/);
  expect(enabled).toBeChecked();

  await user.click(enabled);
  const confirm = within(
    await screen.findByRole("dialog", { name: "Disable source" }),
  );
  expect(
    confirm.getByText(
      "3 mapping entries play from this source. They will be skipped until the source is enabled again.",
    ),
  ).toBeInTheDocument();
  expect(confirm.getByText("Home")).toBeInTheDocument();
  await user.click(confirm.getByRole("button", { name: "Disable source" }));

  await waitFor(() => expect(enabled).not.toBeChecked());
  expect(writes).toEqual(['PATCH 1 {"enabled":false}']);

  await user.click(enabled);
  await waitFor(() => expect(enabled).toBeChecked());
  expect(writes).toEqual([
    'PATCH 1 {"enabled":false}',
    'PATCH 1 {"enabled":true}',
  ]);
});

test("cancelling a disable sends nothing", async () => {
  const { user, section } = await openSource("Home");
  await user.click(section("Status").getByRole("switch", { name: /Enabled/ }));
  const confirm = within(
    await screen.findByRole("dialog", { name: "Disable source" }),
  );
  await user.click(confirm.getByRole("button", { name: "Cancel" }));

  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(writes).toEqual([]);
});

test("delete confirms with the name and count, then closes the panel", async () => {
  const { user, section } = await openSource("Attic");
  await user.click(
    section("Danger zone").getByRole("button", { name: "Delete source" }),
  );
  const confirm = within(
    await screen.findByRole("dialog", { name: "Delete source" }),
  );
  expect(confirm.getByText("Attic")).toBeInTheDocument();
  expect(
    confirm.getByText(/^1 mapping entry plays from this source\. It stays/),
  ).toBeInTheDocument();
  await user.click(confirm.getByRole("button", { name: "Delete source" }));

  expect(await screen.findByText("Source deleted.")).toBeInTheDocument();
  await waitFor(() =>
    expect(
      screen.queryByRole("region", { name: "Attic" }),
    ).not.toBeInTheDocument(),
  );
  expect(writes).toEqual(["DELETE 2"]);
  expect(store.sources.map((source) => source.id)).toEqual([1]);
});

async function openIndex(name = "Home") {
  const view = await openSource(name);
  const index = within(
    view.section("Status").getByRole("group", { name: "Index" }),
  );
  return { ...view, index };
}

test.each([
  ["no seed", null, /^Not indexed yet\.$/],
  ["a seed counting items", seedFixture(), /^Indexing: counting items…$/],
  [
    "a running seed",
    seedFixture({ items_done: 1200, items_total: 1500 }),
    /^Indexing: 1,200 of 1,500 items$/,
  ],
  [
    "a finished seed",
    seedFixture({ state: "done", finished_at: "2026-01-01T00:00:00.000Z" }),
    /^Indexed/,
  ],
  [
    "a failed seed",
    seedFixture({ state: "failed", error: "source_unavailable" }),
    /^Indexing stopped because the server couldn't be used\./,
  ],
  [
    "another failure",
    seedFixture({ state: "failed", error: "item_unavailable" }),
    /^Indexing failed\./,
  ],
])("the index shows %s", async (_, seed, text) => {
  store.sources[0].seed = seed;
  const { index } = await openIndex();
  expect(index.getByText(text)).toBeInTheDocument();
});

test("a running seed shows its progress", async () => {
  store.sources[0].seed = seedFixture({ items_done: 25, items_total: 100 });
  const { index } = await openIndex();
  expect(
    index.getByRole("progressbar", { name: "Indexing progress" }),
  ).toHaveAttribute("aria-valuenow", "25");
  expect(index.getByRole("button", { name: "Re-index" })).toBeDisabled();
});

test("a throttled seed says when it continues", async () => {
  store.sources[0].seed = seedFixture({
    items_done: 1,
    items_total: 2,
    retry_at: "2026-01-01T00:10:00.000Z",
  });
  const { index } = await openIndex();
  expect(
    index.getByText(/asked BoopBox to slow down\. Indexing continues/),
  ).toBeInTheDocument();
  expect(index.getByRole("time")).toHaveAttribute(
    "datetime",
    "2026-01-01T00:10:00.000Z",
  );
});

test("re-index starts a seed and shows it running", async () => {
  store.sources[0].seed = seedFixture({
    state: "done",
    finished_at: "2026-01-01T00:00:00.000Z",
  });
  const { user, index } = await openIndex();
  await user.click(index.getByRole("button", { name: "Re-index" }));

  expect(
    await index.findByText(/^Indexing: counting items…$/),
  ).toBeInTheDocument();
  expect(writes).toEqual(["POST /api/sources/1/seed"]);
  expect(index.getByRole("button", { name: "Re-index" })).toBeDisabled();
});

test("re-index is off for a disabled source", async () => {
  const { index } = await openIndex("Attic");
  expect(index.getByRole("button", { name: "Re-index" })).toBeDisabled();
});

test("the drawer polls while a seed runs and stops when it's done", async () => {
  store.sources[0].seed = seedFixture({ items_done: 1, items_total: 2 });
  let gets = 0;
  server.use(
    http.get("*/api/sources/1", () => {
      gets += 1;
    }),
  );
  const { index } = await openIndex();
  store.sources[0].seed = seedFixture({
    state: "done",
    items_done: 2,
    items_total: 2,
    finished_at: new Date().toISOString(),
  });

  expect(
    await index.findByText(/^Indexed/, undefined, { timeout: 4000 }),
  ).toBeInTheDocument();
  const settled = gets;
  await new Promise((resolve) => setTimeout(resolve, 2500));
  expect(gets).toBe(settled);
}, 10000);
