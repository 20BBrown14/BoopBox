import { notifications } from "@mantine/notifications";
import type { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, test } from "vitest";
import { App } from "../../../App";
import {
  createDevicesStore,
  deviceFixture,
  devicesHandlers,
  type DevicesStore,
} from "../../handlers/devices";
import { meHandler, userFixture } from "../../handlers/me";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

let store: DevicesStore;
let writes: string[];

beforeEach(() => {
  store = createDevicesStore([
    deviceFixture({ mqtt_account: "boop-kitchen" }),
    deviceFixture({
      id: "attic",
      friendly_name: null,
      revoked: true,
      device_token_set: false,
    }),
  ]);
  writes = [];
  server.use(
    // Returns nothing, so MSW falls through to the store's handlers.
    http.all("*/api/devices/:id/*", ({ request }) => {
      writes.push(`${request.method} ${new URL(request.url).pathname}`);
    }),
    http.all("*/api/devices/:id", async ({ request, params }) => {
      if (request.method === "GET") return;
      const body =
        request.method === "PATCH" ? await request.clone().text() : "";
      writes.push(`${request.method} ${String(params.id)} ${body}`.trim());
    }),
    ...devicesHandlers(store),
  );
});

afterEach(() => {
  notifications.clean();
});

async function openDevice(name: string, route = "/devices") {
  const view = renderWithProviders(<App />, { route });
  if (route === "/devices") {
    await view.user.click(
      await screen.findByRole("link", { name: new RegExp(name) }),
    );
  }
  const panel = within(await screen.findByRole("region", { name }));
  const section = (title: string) =>
    within(panel.getByRole("region", { name: title }));
  return { ...view, panel, section };
}

async function dialog(name?: string | RegExp) {
  return within(await screen.findByRole("dialog", { name }));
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

test("a viewer sees the details and credential state, with no controls", async () => {
  server.use(meHandler(userFixture({ global: ["device.view"] })));
  const { panel, section } = await openDevice("Kitchen");

  const details = section("Details");
  expect(details.getByText("kitchen")).toBeInTheDocument();
  expect(details.getByText("Kitchen")).toBeInTheDocument();
  expect(details.getByText("boop-kitchen")).toBeInTheDocument();
  expect(details.getByText("0.3.3")).toBeInTheDocument();
  expect(details.getAllByRole("time")).toHaveLength(2);

  const credentials = section("Credentials");
  expect(credentials.getAllByText("Set")).toHaveLength(2);

  expect(panel.queryByRole("region", { name: "Name and MQTT" })).toBeNull();
  expect(panel.queryByRole("region", { name: "Danger zone" })).toBeNull();
  expect(panel.queryByRole("button", { name: /Regenerate/ })).toBeNull();
  expect(panel.queryByRole("textbox")).toBeNull();
});

test("a manager edits the name and MQTT account in their own section", async () => {
  const { user, section } = await openDevice("Kitchen");

  expect(section("Details").queryByText("boop-kitchen")).toBeNull();
  const edit = section("Name and MQTT");
  const save = edit.getByRole("button", { name: "Save" });
  expect(save).toBeDisabled();

  const name = edit.getByLabelText(/Friendly name/);
  await user.clear(name);
  await user.type(name, "Big kitchen");
  await user.clear(edit.getByLabelText(/MQTT account/));
  await user.click(save);

  expect(await screen.findByText("Saved.")).toBeInTheDocument();
  expect(writes).toEqual([
    'PATCH kitchen {"friendly_name":"Big kitchen","mqtt_account":null}',
  ]);
  expect(
    await screen.findByRole("region", { name: "Big kitchen" }),
  ).toBeInTheDocument();
});

test("regenerating confirms, reveals the new secret once, then drops it", async () => {
  const { user, section, queryClient } = await openDevice("Kitchen");

  await user.click(
    section("Credentials").getByRole("button", {
      name: "Regenerate OTA secret",
    }),
  );
  const confirm = await dialog("Regenerate OTA secret");
  expect(
    confirm.getByText(
      "The box stops working until it's reflashed with the new secret.",
    ),
  ).toBeInTheDocument();
  expect(writes).toEqual([]);
  await user.click(confirm.getByRole("button", { name: "Regenerate" }));

  const reveal = await dialog("New OTA secret for Kitchen");
  expect(reveal.getByLabelText("OTA secret")).toHaveValue("ota-secret-1");
  expect(reveal.getByText("boopbox_ota_secret")).toBeInTheDocument();
  expect(reveal.queryByText("boopbox_device_token")).toBeNull();
  expect(writes).toEqual(["POST /api/devices/kitchen/ota-secret"]);

  await user.click(reveal.getByRole("checkbox"));
  await user.click(reveal.getByRole("button", { name: "Done" }));

  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(cacheText(queryClient)).not.toContain("ota-secret-1");
});

test("cancelling a regenerate sends nothing", async () => {
  const { user, section } = await openDevice("Kitchen");

  await user.click(
    section("Credentials").getByRole("button", {
      name: "Regenerate device token",
    }),
  );
  await user.click(
    (await dialog("Regenerate device token")).getByRole("button", {
      name: "Cancel",
    }),
  );

  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(writes).toEqual([]);
});

test("a missing credential reads as not set", async () => {
  const { section } = await openDevice("attic");

  const credentials = section("Credentials");
  expect(credentials.getByText("Set")).toBeInTheDocument();
  expect(credentials.getByText("Not set")).toBeInTheDocument();
});

test("revoking confirms first; allowing again doesn't", async () => {
  const { user, panel, section } = await openDevice("Kitchen");
  const allowed = section("Danger zone").getByRole("switch", {
    name: /Allowed to connect/,
  });

  await user.click(allowed);
  const confirm = await dialog("Revoke device");
  expect(
    confirm.getByText(/revoke its broker account too/),
  ).toBeInTheDocument();
  expect(writes).toEqual([]);
  await user.click(confirm.getByRole("button", { name: "Revoke device" }));

  await waitFor(() => expect(allowed).not.toBeChecked());
  expect(await panel.findByText("Revoked")).toBeInTheDocument();

  await user.click(allowed);
  await waitFor(() => expect(allowed).toBeChecked());
  expect(writes).toEqual([
    'PATCH kitchen {"revoked":true}',
    'PATCH kitchen {"revoked":false}',
  ]);
});

test("cancelling the revoke keeps it allowed", async () => {
  const { user, section } = await openDevice("Kitchen");
  const allowed = section("Danger zone").getByRole("switch");

  await user.click(allowed);
  await user.click(
    (await dialog("Revoke device")).getByRole("button", { name: "Cancel" }),
  );

  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(allowed).toBeChecked();
  expect(writes).toEqual([]);
});

test("delete confirms first, then closes the panel", async () => {
  const { user, section } = await openDevice("Kitchen");

  await user.click(
    section("Danger zone").getByRole("button", { name: "Delete device" }),
  );
  const confirm = await dialog("Delete device");
  expect(confirm.getByText("Kitchen")).toBeInTheDocument();
  expect(writes).toEqual([]);
  await user.click(confirm.getByRole("button", { name: "Delete device" }));

  await waitFor(() =>
    expect(screen.queryByRole("region")).not.toBeInTheDocument(),
  );
  expect(writes).toEqual(["DELETE kitchen"]);
  expect(await screen.findByText("Device deleted.")).toBeInTheDocument();
  await waitFor(() =>
    expect(
      screen.queryByRole("link", { name: /Kitchen/ }),
    ).not.toBeInTheDocument(),
  );
});

test("a link to a device you can't see says so in the panel", async () => {
  server.use(
    meHandler(userFixture()),
    http.get("*/api/devices/:id", () =>
      HttpResponse.json(
        { code: "forbidden", message: "forbidden" },
        { status: 403 },
      ),
    ),
  );
  renderWithProviders(<App />, { route: "/devices/secret-box" });

  const panel = within(await screen.findByRole("region", { name: "Device" }));
  expect(
    panel.getByText("You don't have permission to see this device."),
  ).toBeInTheDocument();
  expect(panel.queryByRole("button", { name: "Try again" })).toBeNull();
});
