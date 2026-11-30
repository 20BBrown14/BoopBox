import { notifications } from "@mantine/notifications";
import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, test } from "vitest";
import { App } from "../../../App";
import { meHandler, userFixture } from "../../handlers/me";
import {
  createPermissionsStore,
  permissionsHandlers,
  type PermissionsStore,
} from "../../handlers/permissions";
import {
  createUsersStore,
  userDetailFixture,
  usersHandlers,
} from "../../handlers/users";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

let permissions: PermissionsStore;
let puts: unknown[];

beforeEach(() => {
  const users = createUsersStore([
    userDetailFixture(),
    userDetailFixture({
      id: 2,
      display_name: "Kid",
      is_owner: false,
      login: { provider: "local", username: "kid", label: null },
    }),
  ]);
  permissions = createPermissionsStore({
    2: { global: ["mappings.edit"], devices: { kitchen: ["device.view"] } },
  });
  puts = [];
  server.use(
    // Returns nothing, so MSW falls through to the store's handlers.
    http.put("*/api/users/:id/permissions", async ({ request }) => {
      puts.push(await request.clone().json());
    }),
    ...usersHandlers(users),
    ...permissionsHandlers(permissions),
  );
});

afterEach(() => {
  notifications.clean();
});

async function openUser(name: string) {
  const view = renderWithProviders(<App />, { route: "/users" });
  await view.user.click(
    await screen.findByRole("link", { name: new RegExp(name) }),
  );
  const panel = within(await screen.findByRole("region", { name }));
  return {
    ...view,
    section: within(panel.getByRole("region", { name: "Permissions" })),
  };
}

const box = (
  section: Awaited<ReturnType<typeof openUser>>["section"],
  label: string,
) => section.findByRole("checkbox", { name: new RegExp(label) });

test("shows a checkbox per global-capable permission, ticked from the server", async () => {
  const { section } = await openUser("Kid");

  expect(await box(section, "Edit tag mappings")).toBeChecked();
  expect(await box(section, "Manage users")).not.toBeChecked();
  expect(await box(section, "See boxes")).not.toBeChecked();
  expect(section.getAllByRole("checkbox")).toHaveLength(5);
});

test("Save and Reset are off until something changes", async () => {
  const { user, section } = await openUser("Kid");
  const manage = await box(section, "Manage users");
  const save = section.getByRole("button", { name: "Save permissions" });
  const reset = section.getByRole("button", { name: "Reset" });
  expect(save).toBeDisabled();
  expect(reset).toBeDisabled();

  await user.click(manage);
  expect(save).toBeEnabled();

  await user.click(manage);
  expect(save).toBeDisabled();
});

test("saving sends the whole set, device grants included", async () => {
  const { user, section } = await openUser("Kid");

  await user.click(await box(section, "Manage users"));
  await user.click(await box(section, "Edit tag mappings"));
  await user.click(section.getByRole("button", { name: "Save permissions" }));

  expect(await screen.findByText("Permissions saved.")).toBeInTheDocument();
  expect(puts).toEqual([
    { global: ["users.manage"], devices: { kitchen: ["device.view"] } },
  ]);
  await waitFor(() =>
    expect(
      section.getByRole("button", { name: "Save permissions" }),
    ).toBeDisabled(),
  );
  expect(await box(section, "Manage users")).toBeChecked();
});

test("Reset restores the server's set", async () => {
  const { user, section } = await openUser("Kid");

  await user.click(await box(section, "Manage users"));
  await user.click(await box(section, "Edit tag mappings"));
  await user.click(section.getByRole("button", { name: "Reset" }));

  expect(await box(section, "Manage users")).not.toBeChecked();
  expect(await box(section, "Edit tag mappings")).toBeChecked();
  expect(
    section.getByRole("button", { name: "Save permissions" }),
  ).toBeDisabled();
});

test("the owner reads as all permissions, with nothing to edit", async () => {
  const { section } = await openUser("Owner");

  expect(section.getByText("All permissions")).toBeInTheDocument();
  expect(section.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(section.queryByRole("button")).not.toBeInTheDocument();
});

test("your own permissions are read-only, with a note", async () => {
  server.use(meHandler(userFixture({ global: ["users.manage"] })));
  const { section } = await openUser("Kid");

  expect(
    await section.findByText("You can't change your own permissions."),
  ).toBeInTheDocument();
  for (const checkbox of section.getAllByRole("checkbox")) {
    expect(checkbox).toBeDisabled();
  }
  expect(
    section.queryByRole("button", { name: "Save permissions" }),
  ).toBeNull();
});

test("a server field error shows as a notification", async () => {
  server.use(
    http.put("*/api/users/:id/permissions", () =>
      HttpResponse.json(
        {
          code: "invalid_request",
          message: "unknown device",
          field: "devices.kitchen",
        },
        { status: 422 },
      ),
    ),
  );
  const { user, section } = await openUser("Kid");

  await user.click(await box(section, "Manage users"));
  await user.click(section.getByRole("button", { name: "Save permissions" }));

  expect(await screen.findByText("unknown device")).toBeInTheDocument();
  expect(await box(section, "Manage users")).toBeChecked();
  expect(
    section.getByRole("button", { name: "Save permissions" }),
  ).toBeEnabled();
});

test("an id the UI doesn't know shows as the id", async () => {
  permissions.catalog.permissions.push({ id: "future.thing", scope: "global" });
  const { section } = await openUser("Kid");

  expect(await box(section, "future.thing")).toBeInTheDocument();
});
