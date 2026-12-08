import { notifications } from "@mantine/notifications";
import { type queries, screen, waitFor, within } from "@testing-library/react";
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
import { renderWithProviders } from "../../render";
import { server } from "../../server";

const T = "2026-01-01T00:00:00.000Z";
// A chosen box's chip, as opposed to its entry in the closed option list.
const PILL = ".mantine-Pill-label";
const ENTRY = {
  id: 10,
  source_id: 1,
  source_name: "Home",
  source_usable: true,
  item: "track-1",
  kind: "item" as const,
  title: "Song of Storms",
  status: "ok" as const,
  status_checked_at: null,
};

let store: MappingsStore;
let saves: unknown[];
let detailReads: number;

beforeEach(() => {
  store = createMappingsStore(
    [
      mappingFixture({
        id: 1,
        name: "Zelda",
        slug: "zelda",
        all_devices: false,
        device_ids: ["gone-box", "kitchen"],
        device_count: 2,
        entries: [ENTRY],
        updated_at: T,
      }),
      mappingFixture({ id: 2, name: "Mario", slug: "mario" }),
    ],
    ["kitchen", "attic", "gone-box"],
  );
  saves = [];
  detailReads = 0;
  server.use(
    // Return nothing, so MSW falls through to the store's handlers.
    http.put("*/api/mappings/:id", async ({ request }) => {
      saves.push(await request.clone().json());
    }),
    http.get("*/api/mappings/:id", () => {
      detailReads += 1;
    }),
    ...mappingsHandlers(store),
    ...devicesHandlers(
      createDevicesStore([
        deviceFixture({ id: "kitchen", friendly_name: "Kitchen" }),
        deviceFixture({ id: "attic", friendly_name: "Attic", revoked: true }),
      ]),
    ),
  );
});

afterEach(() => {
  notifications.clean();
});

async function openZelda() {
  const view = renderWithProviders(<App />, { route: "/mappings/1" });
  const region = await screen.findByRole("region", { name: "Zelda" });
  const panel = within(region);
  await panel.findByText("Kitchen", { selector: PILL });
  return { ...view, panel, region };
}

type Panel = ReturnType<typeof within<typeof queries>>;

const nameInput = (panel: Panel) =>
  panel.getByRole("textbox", { name: /^Name/ });
const saveButton = (panel: Panel) =>
  panel.getByRole("button", { name: "Save" });
const discardButton = (panel: Panel) =>
  panel.getByRole("button", { name: "Discard" });

test("the editor starts from the server copy, with nothing to save", async () => {
  const { panel } = await openZelda();

  expect(nameInput(panel)).toHaveValue("Zelda");
  expect(panel.getByText("zelda")).toBeInTheDocument();
  expect(panel.getByRole("radio", { name: /Random/ })).toBeChecked();
  expect(panel.getByRole("radio", { name: /^One/ })).toBeChecked();
  expect(
    panel.getByRole("radio", { name: /All, repeat/ }),
  ).toHaveAccessibleDescription(
    "Plays every item, then starts over, endlessly.",
  );
  expect(panel.getByRole("radio", { name: /Only these boxes/ })).toBeChecked();
  expect(panel.getByText("Kitchen", { selector: PILL })).toBeInTheDocument();
  expect(panel.getByText("gone-box", { selector: PILL })).toBeInTheDocument();
  expect(saveButton(panel)).toBeDisabled();
  expect(discardButton(panel)).toBeDisabled();
});

test("an edit enables Save and Discard; Discard puts the draft back", async () => {
  const { panel, user } = await openZelda();

  await user.type(nameInput(panel), " Songs");
  expect(saveButton(panel)).toBeEnabled();
  expect(discardButton(panel)).toBeEnabled();

  await user.click(discardButton(panel));
  expect(nameInput(panel)).toHaveValue("Zelda");
  expect(saveButton(panel)).toBeDisabled();
});

test("Save sends the whole draft against the copy it started from", async () => {
  const { panel, user } = await openZelda();

  await user.clear(nameInput(panel));
  await user.type(nameInput(panel), "  Zelda Songs ");
  await user.click(panel.getByRole("radio", { name: /Sequential/ }));
  await user.click(panel.getByRole("radio", { name: /All, repeat/ }));
  await user.click(panel.getByRole("radio", { name: /Every box/ }));
  expect(panel.queryByRole("textbox", { name: "Boxes" })).toBeNull();
  await user.click(saveButton(panel));

  expect(await screen.findByText("Saved.")).toBeInTheDocument();
  expect(saves).toEqual([
    {
      expected_updated_at: T,
      name: "Zelda Songs",
      play_order: "sequential",
      play_type: "all_repeat",
      all_devices: true,
      device_ids: ["gone-box", "kitchen"],
      entries: [
        {
          id: 10,
          source_id: 1,
          item: "track-1",
          kind: "item",
          title: "Song of Storms",
        },
      ],
    },
  ]);
  const saved = within(
    await screen.findByRole("region", { name: "Zelda Songs" }),
  );
  expect(saved.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(saved.getByRole("radio", { name: /Sequential/ })).toBeChecked();
});

test("a background refetch leaves the draft alone, and a stale save is a conflict", async () => {
  const { panel, user, queryClient } = await openZelda();
  await user.type(nameInput(panel), " Songs");

  Object.assign(store.mappings[0], {
    name: "Changed elsewhere",
    updated_at: "2026-02-01T00:00:00.000Z",
  });
  const reads = detailReads;
  await queryClient.invalidateQueries({ queryKey: queryKeys.mappings.all });
  await waitFor(() => expect(detailReads).toBeGreaterThan(reads));
  const region = await screen.findByRole("region", {
    name: "Changed elsewhere",
  });
  const fresh = within(region);
  expect(nameInput(fresh)).toHaveValue("Zelda Songs");

  await user.click(saveButton(fresh));

  expect(
    await fresh.findByText("This mapping changed since you opened it."),
  ).toBeInTheDocument();
  expect(saves).toEqual([expect.objectContaining({ expected_updated_at: T })]);

  await user.click(fresh.getByRole("button", { name: "Reload" }));

  await waitFor(() =>
    expect(nameInput(fresh)).toHaveValue("Changed elsewhere"),
  );
  expect(
    fresh.queryByText("This mapping changed since you opened it."),
  ).toBeNull();
  expect(saveButton(fresh)).toBeDisabled();
});

test("closing with unsaved changes asks first", async () => {
  const { panel, user } = await openZelda();
  await user.type(nameInput(panel), " Songs");

  await user.click(panel.getByRole("button", { name: "Close" }));
  const ask = within(
    await screen.findByRole("dialog", { name: "Discard changes?" }),
  );
  await user.click(ask.getByRole("button", { name: "Keep editing" }));

  expect(nameInput(panel)).toHaveValue("Zelda Songs");

  await user.click(panel.getByRole("button", { name: "Close" }));
  await user.click(
    within(
      await screen.findByRole("dialog", { name: "Discard changes?" }),
    ).getByRole("button", { name: "Discard" }),
  );

  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Zelda" })).toBeNull(),
  );
});

test("closing a clean drawer doesn't ask", async () => {
  const { panel, user } = await openZelda();
  await user.click(panel.getByRole("button", { name: "Close" }));
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Zelda" })).toBeNull(),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("switching mappings with unsaved changes asks first", async () => {
  const { panel, user } = await openZelda();
  await user.type(nameInput(panel), " Songs");

  await user.click(screen.getByRole("link", { name: /Mario/ }));
  await user.click(
    within(
      await screen.findByRole("dialog", { name: "Discard changes?" }),
    ).getByRole("button", { name: "Discard" }),
  );

  expect(
    await screen.findByRole("region", { name: "Mario" }),
  ).toBeInTheDocument();
});

test("the browser warns before leaving only while the draft is dirty", async () => {
  const { panel, user } = await openZelda();
  const leave = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(leave()).toBe(false);

  await user.type(nameInput(panel), " Songs");
  expect(leave()).toBe(true);
});

test("an unknown box from the server lands on the boxes field", async () => {
  store.knownDevices = ["kitchen"];
  const { panel, user } = await openZelda();
  await user.type(nameInput(panel), " Songs");

  await user.click(saveButton(panel));

  expect(await panel.findByText("is not a box")).toBeInTheDocument();
});

test("the copy button puts the slug on the clipboard", async () => {
  const { panel, user } = await openZelda();
  await user.click(panel.getByRole("button", { name: "Copy slug" }));
  await expect(navigator.clipboard.readText()).resolves.toBe("zelda");
});

test("delete confirms with the name and slug, then closes the drawer", async () => {
  const { panel, user } = await openZelda();
  await user.type(nameInput(panel), " Songs");

  await user.click(panel.getByRole("button", { name: "Delete mapping" }));
  const confirm = within(
    await screen.findByRole("dialog", { name: "Delete mapping" }),
  );
  expect(
    confirm.getByText("The slug stops working at once and can be used again."),
  ).toBeInTheDocument();
  expect(confirm.getByText("Zelda (zelda)")).toBeInTheDocument();
  await user.click(confirm.getByRole("button", { name: "Delete mapping" }));

  expect(await screen.findByText("Mapping deleted.")).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: /Zelda/ })).toBeNull(),
  );
  expect(screen.queryByRole("dialog", { name: "Discard changes?" })).toBeNull();
  expect(store.mappings.map((m) => m.id)).toEqual([2]);
  await waitFor(() =>
    expect(screen.queryByRole("link", { name: /Zelda/ })).toBeNull(),
  );
});

test("saving a mapping deleted elsewhere closes the drawer", async () => {
  const { panel, user } = await openZelda();
  await user.type(nameInput(panel), " Songs");
  store.mappings = store.mappings.filter((m) => m.id !== 1);

  await user.click(saveButton(panel));

  expect(
    await screen.findByText("This mapping was deleted."),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: /Zelda/ })).toBeNull(),
  );
  expect(screen.queryByRole("dialog", { name: "Discard changes?" })).toBeNull();
});
