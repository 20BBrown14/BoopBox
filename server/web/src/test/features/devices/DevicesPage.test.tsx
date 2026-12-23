import type { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { expect, test } from "vitest";
import { App } from "../../../App";
import { DEVICES_PAGE_SIZE } from "../../../features/devices/DevicesPage";
import {
  createDevicesStore,
  deviceFixture,
  devicesHandlers,
  type DevicesStore,
  statusFixture,
} from "../../handlers/devices";
import { meHandler, userFixture } from "../../handlers/me";
import { LocationDisplay } from "../../LocationDisplay";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

function mixedStore() {
  return createDevicesStore([
    deviceFixture(),
    deviceFixture({
      id: "attic",
      friendly_name: null,
      revoked: true,
      last_seen_at: null,
      firmware_version: null,
    }),
  ]);
}

/** Records each list request's query string. */
function serveDevices(store: DevicesStore) {
  const queries: URLSearchParams[] = [];
  server.use(
    // Returns nothing, so MSW falls through to the store's handler.
    http.get("*/api/devices", ({ request }) => {
      queries.push(new URL(request.url).searchParams);
    }),
    ...devicesHandlers(store),
  );
  return queries;
}

function renderDevices(route = "/devices") {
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

async function openAdd(user: ReturnType<typeof renderDevices>["user"]) {
  await user.click(await screen.findByRole("button", { name: "Add device" }));
  return within(await screen.findByRole("dialog", { name: "Add device" }));
}

test("rows show the name, id, revoked badge, last seen and firmware", async () => {
  serveDevices(mixedStore());
  renderDevices();

  const kitchen = await card("Kitchen");
  expect(kitchen.getByText("kitchen")).toBeInTheDocument();
  expect(kitchen.getByText("0.3.3")).toBeInTheDocument();
  expect(kitchen.queryByText("Revoked")).not.toBeInTheDocument();
  expect(kitchen.getByRole("time")).toBeInTheDocument();

  const attic = await card("attic");
  expect(attic.getByText("Revoked")).toBeInTheDocument();
  expect(attic.getByText("Never")).toBeInTheDocument();
  expect(attic.getByText("Unknown")).toBeInTheDocument();

  expect(screen.getByRole("link", { name: /Kitchen/ })).toHaveAttribute(
    "href",
    "/devices/kitchen",
  );
  expect(
    screen.queryByRole("navigation", { name: "Pages" }),
  ).not.toBeInTheDocument();
});

test("rows show an online dot and what the box is doing", async () => {
  serveDevices(
    createDevicesStore([
      deviceFixture({ status: statusFixture() }),
      deviceFixture({
        id: "hall",
        friendly_name: "Hall",
        status: statusFixture({ online: false }),
      }),
      deviceFixture({ id: "attic", friendly_name: "Attic" }),
    ]),
  );
  renderDevices();

  const kitchen = await card("Kitchen");
  expect(kitchen.getByRole("img", { name: "Online" })).toBeInTheDocument();
  expect(kitchen.getByText("Playing")).toBeInTheDocument();

  const hall = await card("Hall");
  expect(hall.getByRole("img", { name: "Offline" })).toBeInTheDocument();
  expect(hall.queryByText("Playing")).toBeNull();

  const attic = await card("Attic");
  expect(attic.queryByRole("img")).toBeNull();
  expect(attic.queryByText(/^(Playing|Paused|Idle)$/)).toBeNull();
});

test("an empty list invites a manager to add one", async () => {
  serveDevices(createDevicesStore());
  renderDevices();

  expect(
    await screen.findByText("No boxes yet. Add one to get started."),
  ).toBeInTheDocument();
});

test("without devices.manage there's no add button, and a viewer's empty state", async () => {
  server.use(meHandler(userFixture()));
  serveDevices(createDevicesStore());
  renderDevices();

  expect(
    await screen.findByText(
      "You can't see any boxes yet. Ask an admin for access.",
    ),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Add device" }),
  ).not.toBeInTheDocument();
});

test("clicking a row opens it in the panel without leaving /devices", async () => {
  serveDevices(mixedStore());
  const { user } = renderDevices();

  await user.click(await screen.findByRole("link", { name: /Kitchen/ }));

  const panel = within(await screen.findByRole("region", { name: "Kitchen" }));
  expect(panel.getByText("kitchen")).toBeInTheDocument();
  expect(location()).toHaveTextContent(/^\/devices$/);
});

test("a /devices/:id link opens that device in the panel", async () => {
  serveDevices(mixedStore());
  renderDevices("/devices/attic");

  const panel = within(await screen.findByRole("region", { name: "attic" }));
  expect(panel.getByText("Revoked")).toBeInTheDocument();
  expect(location()).toHaveTextContent(/^\/devices$/);
});

test("adding shows both secrets once, then opens the device", async () => {
  const store = mixedStore();
  serveDevices(store);
  const { user, queryClient } = renderDevices();

  const dialog = await openAdd(user);
  await user.type(dialog.getByLabelText(/Device id/), " Hall-1 ");
  expect(dialog.getByLabelText(/Device id/)).toHaveValue(" hall-1 ");
  await user.type(dialog.getByLabelText(/Friendly name/), "Hall");
  await user.click(dialog.getByRole("button", { name: "Add device" }));

  const reveal = within(
    await screen.findByRole("dialog", { name: "Secrets for Hall" }),
  );
  expect(reveal.getByLabelText("OTA secret")).toHaveValue("ota-secret-1");
  expect(reveal.getByLabelText("Device token")).toHaveValue("token-secret-2");
  for (const key of [
    "secrets.yaml",
    "boopbox_ota_secret",
    "boopbox_device_token",
    "device_id",
    "hall-1",
  ]) {
    expect(reveal.getByText(key)).toBeInTheDocument();
  }
  expect(store.devices.at(-1)).toMatchObject({
    id: "hall-1",
    friendly_name: "Hall",
    mqtt_account: null,
  });

  await user.click(reveal.getByRole("checkbox"));
  await user.click(reveal.getByRole("button", { name: "Done" }));

  expect(
    await screen.findByRole("region", { name: "Hall" }),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(await card("Hall")).toBeTruthy();
  expect(cacheText(queryClient)).not.toContain("ota-secret-1");
  expect(cacheText(queryClient)).not.toContain("token-secret-2");
});

test("the id form allows any typing but blocks a bad id", async () => {
  serveDevices(mixedStore());
  const posts: unknown[] = [];
  server.use(
    http.post("*/api/devices", ({ request }) => {
      posts.push(request);
    }),
  );
  const { user } = renderDevices();

  const dialog = await openAdd(user);
  const id = dialog.getByLabelText(/Device id/);
  await user.type(id, "Big.Box");
  expect(id).toHaveValue("big.box");
  expect(
    dialog.getByText("Use only lowercase letters, numbers, _ and -."),
  ).toBeInTheDocument();

  await user.clear(id);
  await user.type(id, "x".repeat(33));
  expect(id).toHaveValue("x".repeat(33));
  await user.click(dialog.getByRole("button", { name: "Add device" }));
  expect(
    await dialog.findByText("Use at most 32 characters."),
  ).toBeInTheDocument();

  await user.clear(id);
  await user.type(id, "all");
  await user.click(dialog.getByRole("button", { name: "Add device" }));
  expect(
    await dialog.findByText('"all" is reserved. Choose another id.'),
  ).toBeInTheDocument();
  expect(posts).toEqual([]);
});

test("a taken id lands on the id field", async () => {
  const store = mixedStore();
  store.deletedIds.push("old");
  serveDevices(store);
  const { user } = renderDevices();

  const dialog = await openAdd(user);
  await user.type(dialog.getByLabelText(/Device id/), "old");
  await user.click(dialog.getByRole("button", { name: "Add device" }));

  expect(
    await dialog.findByText(
      "That id is taken. Ids of deleted devices stay taken.",
    ),
  ).toBeInTheDocument();
  expect(dialog.getByLabelText(/Device id/)).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(screen.queryByRole("dialog", { name: /Secrets/ })).toBeNull();
});

test("a server field error shows under that field", async () => {
  serveDevices(mixedStore());
  server.use(
    http.post("*/api/devices", () =>
      HttpResponse.json(
        {
          code: "invalid_request",
          message: "must not contain line breaks or control characters",
          field: "mqtt_account",
        },
        { status: 422 },
      ),
    ),
  );
  const { user } = renderDevices();

  const dialog = await openAdd(user);
  await user.type(dialog.getByLabelText(/Device id/), "hall");
  await user.type(dialog.getByLabelText(/MQTT account/), "boop");
  await user.click(dialog.getByRole("button", { name: "Add device" }));

  expect(
    await dialog.findByText(
      "must not contain line breaks or control characters",
    ),
  ).toBeInTheDocument();
  expect(dialog.getByLabelText(/MQTT account/)).toHaveAttribute(
    "aria-invalid",
    "true",
  );
});

function manyDevices(count: number) {
  return createDevicesStore(
    Array.from({ length: count }, (_, i) =>
      deviceFixture({
        id: `box-${String(i + 1).padStart(2, "0")}`,
        friendly_name: `Box ${String(i + 1).padStart(2, "0")}`,
      }),
    ),
  );
}

test("page 2 asks for the next offset and goes in the URL", async () => {
  const queries = serveDevices(manyDevices(DEVICES_PAGE_SIZE + 1));
  const { user } = renderDevices();

  const pages = within(
    await screen.findByRole("navigation", { name: "Pages" }),
  );
  await user.click(pages.getByRole("button", { name: "2" }));

  expect(await screen.findByRole("link", { name: /Box 51/ })).toBeVisible();
  expect(location()).toHaveTextContent("/devices?page=2");
  expect(queries.map((query) => query.get("offset"))).toEqual(["0", "50"]);
  expect(queries.at(-1)?.get("limit")).toBe(String(DEVICES_PAGE_SIZE));
});

test("a page past the end is replaced by the last page", async () => {
  serveDevices(manyDevices(DEVICES_PAGE_SIZE + 1));
  renderDevices("/devices?page=9");

  expect(await screen.findByRole("link", { name: /Box 51/ })).toBeVisible();
  expect(location()).toHaveTextContent("/devices?page=2");
});

function listedIds() {
  return screen
    .getAllByRole("link")
    .map((link) => link.getAttribute("href") ?? "")
    .filter((href) => href.startsWith("/devices/"))
    .map((href) => href.slice("/devices/".length));
}

function sortStore() {
  return createDevicesStore([
    deviceFixture({ id: "a-box", friendly_name: "Zebra", last_seen_at: null }),
    deviceFixture({ id: "b-box", friendly_name: null }),
    deviceFixture({
      id: "c-box",
      friendly_name: "attic",
      last_seen_at: "2026-03-01T00:00:00.000Z",
    }),
  ]);
}

test("the default order is by id and the request says so", async () => {
  const queries = serveDevices(sortStore());
  renderDevices();

  await card("Zebra");
  expect(listedIds()).toEqual(["a-box", "b-box", "c-box"]);
  expect(queries[0].get("sort")).toBe("id");
  expect(queries[0].get("order")).toBe("asc");
});

test("sorting by name goes in the URL and asks the server", async () => {
  const queries = serveDevices(sortStore());
  const { user } = renderDevices();
  await card("Zebra");

  await user.click(screen.getByRole("combobox", { name: "Sort by" }));
  await user.click(await screen.findByRole("option", { name: "Name" }));

  await waitFor(() => expect(listedIds()).toEqual(["c-box", "b-box", "a-box"]));
  expect(location()).toHaveTextContent(/^\/devices\?sort=name$/);
  expect(queries.at(-1)?.get("sort")).toBe("name");
});

test("?sort and ?order in the URL are sent", async () => {
  const queries = serveDevices(sortStore());
  renderDevices("/devices?sort=last_seen_at&order=desc");

  await card("Zebra");
  expect(listedIds()).toEqual(["c-box", "b-box", "a-box"]);
  expect(queries[0].get("sort")).toBe("last_seen_at");
  expect(queries[0].get("order")).toBe("desc");
});
