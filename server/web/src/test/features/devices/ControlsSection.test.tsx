import { notifications } from "@mantine/notifications";
import {
  type BoundFunctions,
  type queries,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, expect, test } from "vitest";
import { App } from "../../../App";
import type { Device } from "../../../features/devices/api";
import {
  createDevicesStore,
  deviceFixture,
  devicesHandlers,
  type DevicesStore,
  statusFixture,
} from "../../handlers/devices";
import { meHandler, userFixture } from "../../handlers/me";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

afterEach(() => {
  notifications.clean();
});

function serve(overrides: Partial<Device> = {}): DevicesStore {
  const store = createDevicesStore([
    deviceFixture({ status: statusFixture(), ...overrides }),
  ]);
  server.use(...devicesHandlers(store));
  return store;
}

async function openPanel() {
  const view = renderWithProviders(<App />, { route: "/devices/kitchen" });
  const panel = within(await screen.findByRole("region", { name: "Kitchen" }));
  const controls = () =>
    within(panel.getByRole("region", { name: "Controls" }));
  return { ...view, panel, controls };
}

const buttonNames = (controls: BoundFunctions<typeof queries>) =>
  controls.queryAllByRole("button").map((button) => button.textContent);

test("a button per command the box lists, in its order", async () => {
  serve({
    status: statusFixture({ commands: ["volume_up", "resume", "reboot"] }),
  });
  const { controls } = await openPanel();

  expect(buttonNames(controls())).toEqual(["Volume up", "Play", "reboot"]);
  expect(controls().queryByText("The box is offline.")).toBeNull();
});

test("each button sends its command", async () => {
  const store = serve();
  const { user, controls } = await openPanel();

  for (const label of ["Play", "Pause", "Stop", "Volume up", "Volume down"]) {
    await user.click(controls().getByRole("button", { name: label }));
  }
  await waitFor(() =>
    expect(store.commandsSent).toEqual([
      "kitchen resume",
      "kitchen pause",
      "kitchen stop",
      "kitchen volume_up",
      "kitchen volume_down",
    ]),
  );
});

test("the status refreshes a moment after a command", async () => {
  const store = serve();
  const { user, panel, controls } = await openPanel();

  await user.click(controls().getByRole("button", { name: "Pause" }));
  store.devices[0].status = statusFixture({ player: "paused" });

  const status = within(panel.getByRole("region", { name: "Status" }));
  expect(
    await status.findByText("Paused", undefined, { timeout: 2000 }),
  ).toBeInTheDocument();
});

test("an offline box's buttons are disabled, with a hint", async () => {
  serve({ status: statusFixture({ online: false }) });
  const { controls } = await openPanel();

  expect(controls().getByText("The box is offline.")).toBeInTheDocument();
  const buttons = controls().getAllByRole("button");
  expect(buttons).toHaveLength(5);
  for (const button of buttons) expect(button).toBeDisabled();
});

test("a box with no status has the hint and no buttons", async () => {
  serve({ status: null });
  const { controls } = await openPanel();

  expect(controls().getByText("The box is offline.")).toBeInTheDocument();
  expect(controls().queryAllByRole("button")).toEqual([]);
});

test("an online box that lists no commands has no controls", async () => {
  serve({ status: statusFixture({ commands: [] }) });
  const { panel } = await openPanel();

  expect(panel.queryByRole("region", { name: "Controls" })).toBeNull();
});

test.each([
  ["a viewer", { global: ["device.view"] }],
  ["control of another box", { devices: { hall: ["device.control"] } }],
])("%s has no controls", async (_, permissions) => {
  server.use(meHandler(userFixture(permissions)));
  serve();
  const { panel } = await openPanel();

  expect(panel.queryByRole("region", { name: "Controls" })).toBeNull();
});

test("control of this box shows them", async () => {
  server.use(
    meHandler(
      userFixture({ devices: { kitchen: ["device.view", "device.control"] } }),
    ),
  );
  serve();
  const { controls } = await openPanel();

  expect(buttonNames(controls())).toHaveLength(5);
});

test("a revoked box has no controls", async () => {
  serve({ revoked: true });
  const { panel } = await openPanel();

  expect(panel.queryByRole("region", { name: "Controls" })).toBeNull();
});

test("a command the box stopped supporting shows why", async () => {
  const store = serve();
  const { user, controls } = await openPanel();

  store.devices[0].status = statusFixture({ commands: ["resume"] });
  await user.click(controls().getByRole("button", { name: "Pause" }));

  expect(
    await screen.findByText("The box's firmware doesn't support that command."),
  ).toBeInTheDocument();
  expect(store.commandsSent).toEqual([]);
});

test("a server without the broker says so", async () => {
  serve();
  server.use(
    http.post("*/api/devices/:id/commands", () =>
      HttpResponse.json(
        { code: "mqtt_unavailable", message: "mqtt" },
        { status: 503 },
      ),
    ),
  );
  const { user, controls } = await openPanel();

  await user.click(controls().getByRole("button", { name: "Stop" }));

  expect(
    await screen.findByText(
      "The server isn't connected to the MQTT broker, so it can't reach the box.",
    ),
  ).toBeInTheDocument();
});
