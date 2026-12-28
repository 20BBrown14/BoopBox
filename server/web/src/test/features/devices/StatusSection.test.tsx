import {
  type BoundFunctions,
  type queries,
  screen,
  within,
} from "@testing-library/react";
import { http } from "msw";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "../../../App";
import {
  DEVICE_POLL_MS,
  type DeviceStatus,
} from "../../../features/devices/api";
import {
  createDevicesStore,
  deviceFixture,
  devicesHandlers,
  statusFixture,
} from "../../handlers/devices";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

afterEach(() => {
  vi.useRealTimers();
});

function serve(status: DeviceStatus | null) {
  const store = createDevicesStore([deviceFixture({ status })]);
  let gets = 0;
  server.use(
    // Returns nothing, so MSW falls through to the store's handler.
    http.get("*/api/devices/kitchen", () => {
      gets += 1;
    }),
    ...devicesHandlers(store),
  );
  return { store, gets: () => gets };
}

async function openStatus() {
  const view = renderWithProviders(<App />, { route: "/devices/kitchen" });
  const panel = within(await screen.findByRole("region", { name: "Kitchen" }));
  const status = within(panel.getByRole("region", { name: "Status" }));
  return { ...view, status };
}

const field = (status: BoundFunctions<typeof queries>, label: string) =>
  status.getByText(label).nextElementSibling as HTMLElement;

test("a box that hasn't reported says so, with its last seen time", async () => {
  serve(null);
  const { status } = await openStatus();

  expect(status.getByText("No status yet.")).toBeInTheDocument();
  expect(status.getByRole("time")).toBeInTheDocument();
  for (const label of ["Player", "Volume", "Battery", "WiFi signal"]) {
    expect(field(status, label)).toHaveTextContent(/^- -$/);
  }
});

test("a playing box shows what it's playing and its readings", async () => {
  serve(statusFixture());
  const { status } = await openStatus();

  expect(status.getByText("Online")).toBeInTheDocument();
  const player = within(field(status, "Player"));
  expect(player.getByText("Playing")).toBeInTheDocument();
  expect(player.getByText("boop/zelda")).toBeInTheDocument();
  expect(player.getByText("Item 3")).toBeInTheDocument();
  expect(status.getByRole("progressbar", { name: "Volume" })).toHaveAttribute(
    "aria-valuenow",
    "40",
  );
  expect(within(field(status, "Volume")).getByText("40%")).toBeInTheDocument();
  expect(status.queryByText("Muted")).toBeNull();
  expect(field(status, "Battery")).toHaveTextContent("81%");
  expect(field(status, "WiFi signal")).toHaveTextContent("-63 dBm");
});

test("a paused box shows the slug without a position outside a pass", async () => {
  serve(statusFixture({ player: "paused", pos: null }));
  const { status } = await openStatus();

  const player = within(field(status, "Player"));
  expect(player.getByText("Paused")).toBeInTheDocument();
  expect(player.getByText("boop/zelda")).toBeInTheDocument();
  expect(player.queryByText(/^Item/)).toBeNull();
});

test("an idle, muted box with no gauge", async () => {
  serve(
    statusFixture({
      player: "idle",
      slug: null,
      pos: null,
      volume: 0,
      muted: true,
      battery: null,
      rssi: null,
    }),
  );
  const { status } = await openStatus();

  expect(field(status, "Player")).toHaveTextContent(/^Idle$/);
  expect(within(field(status, "Volume")).getByText("Muted")).toBeVisible();
  expect(field(status, "Battery")).toHaveTextContent("Unknown");
  expect(field(status, "WiFi signal")).toHaveTextContent("Unknown");
});

test("after the last will the readings stay but the player doesn't", async () => {
  serve(statusFixture({ online: false }));
  const { status } = await openStatus();

  expect(status.getByText("Offline")).toBeInTheDocument();
  expect(field(status, "Player")).toHaveTextContent(/^- -$/);
  expect(status.queryByText("boop/zelda")).toBeNull();
  expect(field(status, "Battery")).toHaveTextContent("81%");
  expect(within(field(status, "Volume")).getByText("40%")).toBeVisible();
});

test("the drawer polls while it's open, and stops once closed", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const served = serve(statusFixture());
  const { user, status } = await openStatus();

  served.store.devices[0].status = statusFixture({ player: "paused" });
  await vi.advanceTimersByTimeAsync(DEVICE_POLL_MS);
  expect(await status.findByText("Paused")).toBeInTheDocument();

  await user.keyboard("{Escape}");
  const settled = served.gets();
  await vi.advanceTimersByTimeAsync(DEVICE_POLL_MS * 3);
  expect(served.gets()).toBe(settled);
});
