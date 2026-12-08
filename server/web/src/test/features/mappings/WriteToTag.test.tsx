import { notifications } from "@mantine/notifications";
import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, test } from "vitest";
import { App } from "../../../App";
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
import { renderWithProviders } from "../../render";
import { server } from "../../server";

let store: MappingsStore;

beforeEach(() => {
  store = createMappingsStore([
    mappingFixture({ id: 1, name: "Zelda", slug: "zelda" }),
  ]);
  server.use(
    ...mappingsHandlers(store),
    ...devicesHandlers(
      createDevicesStore([
        deviceFixture({ id: "kitchen", friendly_name: "Kitchen" }),
        deviceFixture({ id: "hall", friendly_name: null }),
        deviceFixture({ id: "attic", friendly_name: "Attic", revoked: true }),
      ]),
    ),
  );
});

afterEach(() => {
  notifications.clean();
});

async function open() {
  const view = renderWithProviders(<App />, { route: "/mappings/1" });
  const panel = within(await screen.findByRole("region", { name: "Zelda" }));
  return { ...view, panel };
}

const boxSelect = () =>
  screen.findByRole("combobox", { name: /^Write to tag/ });
const send = () => screen.getByRole("button", { name: "Send" });

function asUser(devices: Record<string, string[]>) {
  server.use(meHandler(userFixture({ global: ["mappings.edit"], devices })));
}

test("the owner can send to any box that isn't revoked", async () => {
  const { user } = await open();
  const select = await boxSelect();
  expect(select).toHaveAccessibleDescription(
    "The next tag booped on that box gets this slug.",
  );
  expect(send()).toBeDisabled();

  await user.click(select);
  expect(await screen.findByRole("option", { name: "Kitchen" })).toBeVisible();
  expect(screen.getByRole("option", { name: "hall" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "Attic" })).toBeNull();
  await user.click(screen.getByRole("option", { name: "Kitchen" }));
  await user.click(send());

  expect(
    await screen.findByText(
      "Sent to Kitchen. Boop a tag on it within 30 seconds.",
    ),
  ).toBeInTheDocument();
  expect(store.writes).toEqual([{ mapping_id: 1, device_id: "kitchen" }]);
});

test("a user sees only the boxes they control, and one is preselected", async () => {
  asUser({ hall: ["device.control"], kitchen: ["device.view"] });
  const { user } = await open();

  expect(await boxSelect()).toHaveValue("hall");
  await user.click(send());

  await screen.findByText("Sent to hall. Boop a tag on it within 30 seconds.");
  expect(store.writes).toEqual([{ mapping_id: 1, device_id: "hall" }]);
});

test("without a box to control, Write to tag is hidden", async () => {
  asUser({ kitchen: ["device.view"] });
  const { queryClient } = await open();
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));

  expect(screen.queryByRole("combobox", { name: /^Write to tag/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
});

test("it works with unsaved changes and leaves the draft alone", async () => {
  asUser({ hall: ["device.control"] });
  const { panel, user } = await open();
  const name = panel.getByRole("textbox", { name: /^Name/ });
  await user.type(name, " Songs");

  await boxSelect();
  await user.click(send());

  await screen.findByText("Sent to hall. Boop a tag on it within 30 seconds.");
  expect(name).toHaveValue("Zelda Songs");
  expect(panel.getByRole("button", { name: "Save" })).toBeEnabled();
});

test("a rejected box shows on the select", async () => {
  asUser({ hall: ["device.control"] });
  server.use(
    http.post("*/api/mappings/:id/write-tag", () =>
      HttpResponse.json(
        {
          code: "invalid_request",
          message: "is not a box that can be sent commands",
          field: "device_id",
        },
        { status: 422 },
      ),
    ),
  );
  const { user } = await open();
  await boxSelect();
  await user.click(send());

  expect(
    await screen.findByText("is not a box that can be sent commands"),
  ).toBeInTheDocument();
});

test("no broker connection says so, without the generic notice", async () => {
  asUser({ hall: ["device.control"] });
  server.use(
    http.post("*/api/mappings/:id/write-tag", () =>
      HttpResponse.json(
        { code: "mqtt_unavailable", message: "mqtt is not connected" },
        { status: 503 },
      ),
    ),
  );
  const { user } = await open();
  await boxSelect();
  await user.click(send());

  expect(
    await screen.findByText(
      "The server isn't connected to the MQTT broker, so it can't reach the box.",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByText("Something went wrong")).toBeNull();
});

test("sending for a mapping deleted elsewhere closes the drawer", async () => {
  asUser({ hall: ["device.control"] });
  const { user } = await open();
  await boxSelect();
  store.mappings = [];

  await user.click(send());

  expect(
    await screen.findByText("This mapping was deleted."),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Zelda" })).toBeNull(),
  );
});
