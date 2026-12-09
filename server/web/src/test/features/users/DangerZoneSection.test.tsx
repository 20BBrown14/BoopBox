import { notifications } from "@mantine/notifications";
import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, test } from "vitest";
import { App } from "../../../App";
import { meHandler, userFixture } from "../../handlers/me";
import {
  createUsersStore,
  userDetailFixture,
  usersHandlers,
  type UsersStore,
} from "../../handlers/users";
import {
  createPermissionsStore,
  permissionsHandlers,
} from "../../handlers/permissions";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

let store: UsersStore;
let writes: string[];

beforeEach(() => {
  store = createUsersStore([
    userDetailFixture(),
    userDetailFixture({
      id: 2,
      display_name: "Kid",
      is_owner: false,
      login: { provider: "local", username: "kid", label: null },
    }),
    userDetailFixture({
      id: 3,
      display_name: "Gone",
      is_owner: false,
      status: "disabled",
    }),
  ]);
  writes = [];
  server.use(
    // Returns nothing, so MSW falls through to the store's handlers.
    http.all("*/api/users/:id", async ({ request, params }) => {
      if (request.method === "GET") return;
      const body =
        request.method === "PATCH" ? await request.clone().text() : "";
      writes.push(`${request.method} ${String(params.id)} ${body}`.trim());
    }),
    ...usersHandlers(store),
    ...permissionsHandlers(createPermissionsStore()),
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
    panel,
    section: within(panel.getByRole("region", { name: "Danger zone" })),
  };
}

async function dialogButton(name: string) {
  const dialog = within(await screen.findByRole("dialog"));
  return dialog.getByRole("button", { name });
}

test("hidden for the owner, with a note", async () => {
  const { section } = await openUser("Owner");

  expect(
    section.getByText("The owner can't be disabled or deleted."),
  ).toBeInTheDocument();
  expect(section.queryByRole("switch")).not.toBeInTheDocument();
  expect(section.queryByRole("button")).not.toBeInTheDocument();
});

test("hidden for yourself, with a note", async () => {
  server.use(meHandler(userFixture({ global: ["users.manage"] })));
  const { section } = await openUser("Kid");

  expect(
    section.getByText(/can't disable or delete yourself/),
  ).toBeInTheDocument();
  expect(section.queryByRole("switch")).not.toBeInTheDocument();
  expect(section.queryByRole("button")).not.toBeInTheDocument();
});

test("delete confirms first, then closes the panel", async () => {
  const { user, section } = await openUser("Kid");

  await user.click(section.getByRole("button", { name: "Delete user" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("Kid")).toBeInTheDocument();
  expect(writes).toEqual([]);
  await user.click(dialog.getByRole("button", { name: "Delete user" }));

  await waitFor(() =>
    expect(screen.queryByRole("region")).not.toBeInTheDocument(),
  );
  expect(writes).toEqual(["DELETE 2"]);
  expect(await screen.findByText("User deleted.")).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.queryByRole("link", { name: /Kid/ })).not.toBeInTheDocument(),
  );
});

test("cancelling the delete keeps the user", async () => {
  const { user, section } = await openUser("Kid");

  await user.click(section.getByRole("button", { name: "Delete user" }));
  await user.click(await dialogButton("Cancel"));

  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(writes).toEqual([]);
  expect(screen.getByRole("region", { name: "Kid" })).toBeInTheDocument();
});

test("disabling confirms first and updates the status badge", async () => {
  const { user, panel, section } = await openUser("Kid");
  const enabled = section.getByRole("switch", { name: /Enabled/ });
  expect(enabled).toBeChecked();

  await user.click(enabled);
  await user.click(await dialogButton("Disable user"));

  expect(await panel.findByText("Disabled")).toBeInTheDocument();
  expect(panel.queryByText("Active")).not.toBeInTheDocument();
  expect(section.getByRole("switch", { name: /Enabled/ })).not.toBeChecked();
  expect(writes).toEqual(['PATCH 2 {"disabled":true}']);
});

test("cancelling the disable sends nothing", async () => {
  const { user, section } = await openUser("Kid");

  await user.click(section.getByRole("switch", { name: /Enabled/ }));
  await user.click(await dialogButton("Cancel"));

  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(writes).toEqual([]);
  expect(section.getByRole("switch", { name: /Enabled/ })).toBeChecked();
});

test("enabling needs no confirm", async () => {
  const { user, panel, section } = await openUser("Gone");

  await user.click(section.getByRole("switch", { name: /Enabled/ }));

  expect(await panel.findByText("Active")).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(writes).toEqual(['PATCH 3 {"disabled":false}']);
});

test("a refused change shows the server's message", async () => {
  server.use(
    http.delete("*/api/users/:id", () =>
      HttpResponse.json(
        { code: "invalid_request", message: "you can't delete yourself" },
        { status: 422 },
      ),
    ),
  );
  const { user, section } = await openUser("Kid");

  await user.click(section.getByRole("button", { name: "Delete user" }));
  await user.click(await dialogButton("Delete user"));

  expect(
    await screen.findByText("you can't delete yourself"),
  ).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Kid" })).toBeInTheDocument();
});
