import { notifications } from "@mantine/notifications";
import { screen, waitFor, within } from "@testing-library/react";
import { http } from "msw";
import { afterEach, beforeEach, expect, test } from "vitest";
import { App } from "../../../App";
import {
  createDevicesStore,
  deviceFixture,
  devicesHandlers,
} from "../../handlers/devices";
import { meHandler, userFixture } from "../../handlers/me";
import {
  createMixesStore,
  mixFixture,
  mixesHandlers,
  type MixesStore,
} from "../../handlers/mixes";
import {
  createUsersStore,
  userDetailFixture,
  usersHandlers,
} from "../../handlers/users";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

const KID = { id: 2, display_name: "Kid" };
const SAM = { id: 3, display_name: "Sam" };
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

let store: MixesStore;
let saves: { public?: boolean }[];
let owners: unknown[];

/** Sam's public 1, Kid's own 2, and Kid's 3, which also plays on a box Kid
 * can't see. */
beforeEach(() => {
  store = createMixesStore(
    [
      mixFixture({
        id: 1,
        name: "Zelda",
        slug: "zelda",
        owner: SAM,
        public: true,
        can_edit: false,
        entries: [ENTRY],
      }),
      mixFixture({
        id: 2,
        name: "Bedtime",
        slug: "bedtime",
        owner: KID,
        entries: [ENTRY],
      }),
      mixFixture({
        id: 3,
        name: "Kitchen songs",
        slug: "kitchen-songs",
        owner: KID,
        all_devices: false,
        device_ids: ["kitchen"],
        device_count: 1,
        hidden_device_count: 2,
      }),
    ],
    ["kitchen"],
  );
  store.userId = KID.id;
  saves = [];
  owners = [];
  server.use(
    http.put("*/api/mixes/:id", async ({ request }) => {
      saves.push((await request.clone().json()) as { public?: boolean });
    }),
    http.put("*/api/mixes/:id/owner", async ({ request }) => {
      owners.push(await request.clone().json());
    }),
    ...mixesHandlers(store),
    ...devicesHandlers(
      createDevicesStore([
        deviceFixture({ id: "kitchen", friendly_name: "Kitchen" }),
        deviceFixture({ id: "attic", friendly_name: "Attic" }),
      ]),
    ),
  );
});

afterEach(() => {
  notifications.clean();
});

function asKid(global: string[] = ["mixes.edit"]) {
  server.use(
    meHandler(
      userFixture({
        global,
        devices: { kitchen: ["device.view", "device.control"] },
      }),
    ),
  );
}

async function open(id: number, name: string) {
  const view = renderWithProviders(<App />, { route: `/mixes/${id}` });
  const region = await screen.findByRole("region", { name });
  return { ...view, panel: within(region) };
}

test("another user's public mix is read-only", async () => {
  asKid();
  const { panel } = await open(1, "Zelda");

  expect(panel.getByText("Sam")).toBeInTheDocument();
  expect(panel.getByText("Random")).toBeInTheDocument();
  expect(panel.getByText("Yes")).toBeInTheDocument();
  expect(panel.getByText("Every box")).toBeInTheDocument();
  expect(panel.getByText("Song of Storms")).toBeInTheDocument();
  expect(panel.queryByRole("textbox", { name: /^Name/ })).toBeNull();
  expect(panel.queryByRole("radio")).toBeNull();
  expect(panel.queryByRole("switch")).toBeNull();
  for (const name of [
    "Save",
    "Discard",
    "Delete mix",
    "Add entries",
    "Check entries",
    /Move .* up/,
    /Remove/,
  ]) {
    expect(panel.queryByRole("button", { name })).toBeNull();
  }
  expect(panel.getByRole("button", { name: "Copy" })).toBeInTheDocument();
  expect(
    await panel.findByRole("combobox", { name: /^Write to tag/ }),
  ).toBeInTheDocument();
});

test("sections run details, entries, playback, boxes, then the danger zone", async () => {
  asKid();
  const { panel } = await open(2, "Bedtime");

  expect(
    panel.getAllByRole("heading", { level: 3 }).map((h) => h.textContent),
  ).toEqual(["Details", "Entries", "Playback", "Boxes", "Danger zone"]);
});

test("Public sits in Details", async () => {
  asKid();
  const { panel } = await open(2, "Bedtime");

  const details = panel.getByRole("region", { name: "Details" });
  expect(
    within(details).getByRole("switch", { name: /Public/ }),
  ).toBeInTheDocument();
  expect(
    within(panel.getByRole("region", { name: "Playback" })).queryByRole(
      "switch",
    ),
  ).toBeNull();
});

test("Duplicate sits next to the name in the header", async () => {
  asKid();
  const { panel } = await open(2, "Bedtime");

  const title = panel.getByRole("heading", { level: 2, name: "Bedtime" });
  expect(
    within(title.parentElement as HTMLElement).getByRole("button", {
      name: "Duplicate",
    }),
  ).toBeInTheDocument();
});

test("your own mix is editable, with Public and Duplicate", async () => {
  asKid();
  const { panel } = await open(2, "Bedtime");

  expect(panel.getByRole("textbox", { name: /^Name/ })).toHaveValue("Bedtime");
  expect(
    panel.getByRole("switch", { name: /Public/ }),
  ).toHaveAccessibleDescription("Other users can see and copy it.");
  expect(panel.getByRole("button", { name: "Duplicate" })).toBeInTheDocument();
  expect(panel.getByRole("button", { name: "Delete mix" })).toBeEnabled();
  expect(panel.queryByText("Owner")).toBeNull();
  expect(panel.queryByRole("button", { name: "Change owner" })).toBeNull();
});

test("Public is saved with the rest of the draft", async () => {
  asKid();
  const { panel, user } = await open(2, "Bedtime");

  await user.click(panel.getByRole("switch", { name: /Public/ }));
  await user.click(panel.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(saves).toHaveLength(1));
  expect(saves[0].public).toBe(true);
  await waitFor(() => expect(store.mixes[1].public).toBe(true));
});

test("without mixes.edit your own mix is read-only and can't be copied", async () => {
  asKid([]);
  store.mixes[1].can_edit = false;
  const { panel } = await open(2, "Bedtime");

  expect(panel.getByText("No")).toBeInTheDocument();
  expect(panel.queryByRole("button", { name: "Save" })).toBeNull();
  expect(panel.queryByRole("button", { name: "Duplicate" })).toBeNull();
  expect(panel.queryByText("Owner")).toBeNull();
});

test("boxes you can't see are noted, and block Delete", async () => {
  asKid();
  const { panel } = await open(3, "Kitchen songs");

  expect(
    panel.getByText("Also plays on 2 boxes you can't see."),
  ).toBeInTheDocument();
  expect(panel.getByRole("button", { name: "Delete mix" })).toBeDisabled();
  expect(
    panel.getByText("It also plays on boxes you can't see."),
  ).toBeInTheDocument();
});

test("a read-only mix notes hidden boxes too", async () => {
  asKid();
  Object.assign(store.mixes[0], {
    all_devices: false,
    device_ids: ["kitchen", "attic"],
    hidden_device_count: 1,
  });
  const { panel } = await open(1, "Zelda");

  expect(panel.getByText("Kitchen, Attic")).toBeInTheDocument();
  expect(
    panel.getByText("Also plays on 1 box you can't see."),
  ).toBeInTheDocument();
});

test("Copy opens the copy and focuses Write to tag", async () => {
  asKid();
  const { panel, user } = await open(1, "Zelda");

  await user.click(panel.getByRole("button", { name: "Copy" }));

  expect(
    await screen.findByText("Copied. Write it to a tag to play it."),
  ).toBeInTheDocument();
  expect(store.copies).toEqual([1]);
  const copy = within(await screen.findByRole("region", { name: "Zelda" }));
  await waitFor(() =>
    expect(copy.getByRole("button", { name: "Duplicate" })).toBeInTheDocument(),
  );
  expect(copy.getByRole("textbox", { name: /^Name/ })).toHaveValue("Zelda");
  await waitFor(() =>
    expect(copy.getByRole("combobox", { name: /^Write to tag/ })).toHaveFocus(),
  );
});

test("Duplicate names the copy and says so", async () => {
  asKid();
  const { panel, user } = await open(2, "Bedtime");

  await user.click(panel.getByRole("button", { name: "Duplicate" }));

  expect(
    await screen.findByText("Duplicated. Write it to a tag to play it."),
  ).toBeInTheDocument();
  expect(
    await screen.findByRole("region", { name: "Bedtime copy" }),
  ).toBeInTheDocument();
});

test("Copy waits for unsaved changes", async () => {
  asKid();
  const { panel, user } = await open(2, "Bedtime");

  await user.type(panel.getByRole("textbox", { name: /^Name/ }), "!");
  const button = panel.getByRole("button", { name: "Duplicate" });
  expect(button).toHaveAttribute("aria-disabled", "true");

  await user.click(button);
  expect(store.copies).toEqual([]);
});

// The server owner

function asServerOwner() {
  store.userId = 1;
  store.mixes[0].can_edit = true;
  server.use(
    ...usersHandlers(
      createUsersStore([
        userDetailFixture(),
        userDetailFixture({ id: 2, display_name: "Kid", is_owner: false }),
        userDetailFixture({ id: 3, display_name: "Sam", is_owner: false }),
        userDetailFixture({
          id: 4,
          display_name: "Off",
          is_owner: false,
          status: "disabled",
        }),
      ]),
    ),
  );
}

test("the server owner edits anyone's mix and can change its owner", async () => {
  asServerOwner();
  const { panel, user } = await open(1, "Zelda");

  expect(
    within(panel.getByRole("region", { name: "Details" })).getByRole(
      "combobox",
      { name: "Owner" },
    ),
  ).toBeInTheDocument();
  expect(panel.getByRole("textbox", { name: /^Name/ })).toBeInTheDocument();
  expect(panel.getByRole("button", { name: "Copy" })).toBeInTheDocument();
  const select = await panel.findByRole("combobox", { name: "Owner" });
  await waitFor(() => expect(select).toHaveValue("Sam"));
  const change = panel.getByRole("button", { name: "Change owner" });
  expect(change).toBeDisabled();

  await user.click(select);
  await waitFor(() =>
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["Kid", "Owner", "Sam"]),
  );
  await user.click(screen.getByRole("option", { name: "Kid" }));
  await user.click(change);

  expect(await screen.findByText("Owner changed.")).toBeInTheDocument();
  expect(owners).toEqual([{ user_id: 2 }]);
  await waitFor(() =>
    expect(panel.getByRole("combobox", { name: "Owner" })).toHaveValue("Kid"),
  );
});

test("changing the owner waits for unsaved changes", async () => {
  asServerOwner();
  const { panel, user } = await open(1, "Zelda");

  await user.type(panel.getByRole("textbox", { name: /^Name/ }), "!");
  await user.click(await panel.findByRole("combobox", { name: "Owner" }));
  await user.click(await screen.findByRole("option", { name: "Kid" }));

  expect(panel.getByRole("button", { name: "Change owner" })).toBeDisabled();
  expect(panel.getByText("Save your changes first.")).toBeInTheDocument();
});
