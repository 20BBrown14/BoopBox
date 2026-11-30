import { notifications } from "@mantine/notifications";
import type { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, test } from "vitest";
import { App } from "../../../App";
import {
  createUsersStore,
  INVITE_BASE_URL,
  userDetailFixture,
  usersHandlers,
  type UsersStore,
} from "../../handlers/users";
import {
  createPermissionsStore,
  permissionsHandlers,
} from "../../handlers/permissions";
import { meHandler, userFixture } from "../../handlers/me";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

let store: UsersStore;
let requests: string[];

beforeEach(() => {
  store = createUsersStore([
    userDetailFixture(),
    userDetailFixture({
      id: 2,
      display_name: "Kid",
      is_owner: false,
      login: { provider: "local", username: "kid", label: null },
      locked: true,
    }),
    userDetailFixture({
      id: 3,
      display_name: "Pending",
      is_owner: false,
      status: "pending",
      login: null,
      last_login_at: null,
    }),
    userDetailFixture({
      id: 4,
      display_name: "Gone",
      is_owner: false,
      status: "disabled",
    }),
  ]);
  requests = [];
  server.use(
    // Returns nothing, so MSW falls through to the store's handlers.
    http.all("*/api/users/:id/:action", ({ request, params }) => {
      if (request.method === "GET") return;
      requests.push(
        `${request.method} ${String(params.id)} ${String(params.action)}`,
      );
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
    section: within(panel.getByRole("region", { name: "Login & invite" })),
  };
}

function inviteUrl(url: string) {
  server.use(
    http.post("*/api/users/:id/invites", () =>
      HttpResponse.json(
        { code: "the-code", url, expires_at: "2026-02-01T00:00:00.000Z" },
        { status: 201 },
      ),
    ),
  );
}

function cacheText(client: QueryClient): string {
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

async function confirm(user: UserEvent, label: string) {
  const dialog = within(await screen.findByRole("dialog"));
  await user.click(dialog.getByRole("button", { name: label }));
}

test("the invite reveal shows the link and the code, then drops them", async () => {
  const { user, section, queryClient } = await openUser("Pending");
  expect(section.getByText("Pending, no login yet")).toBeInTheDocument();

  await user.click(section.getByRole("button", { name: "Invite" }));

  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByLabelText("Invite link")).toHaveValue(
    `${INVITE_BASE_URL}/invite#code=invite-code-3-1`,
  );
  expect(dialog.getByLabelText("Invite code")).toHaveValue("invite-code-3-1");
  expect(
    dialog.queryByText("This link only works on the server"),
  ).not.toBeInTheDocument();

  await user.click(dialog.getByLabelText("I've saved it somewhere safe"));
  await user.click(dialog.getByRole("button", { name: "Done" }));

  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(await section.findByText("Open invite expires")).toBeInTheDocument();
  expect(cacheText(queryClient)).not.toContain("invite-code-3-1");
});

test("a 127.0.0.1 link warns and links to server settings in a new tab", async () => {
  inviteUrl("http://127.0.0.1:8000/invite#code=the-code");
  const { user, section } = await openUser("Pending");

  await user.click(section.getByRole("button", { name: "Invite" }));

  const dialog = within(await screen.findByRole("dialog"));
  expect(
    dialog.getByText("This link only works on the server"),
  ).toBeInTheDocument();
  const link = dialog.getByRole("link", { name: /server settings/ });
  expect(link).toHaveAttribute("href", "/server-settings");
  expect(link).toHaveAttribute("target", "_blank");
});

test("without server settings access the warning has no link", async () => {
  server.use(meHandler(userFixture({ global: ["users.manage"] })));
  inviteUrl("http://localhost:8000/invite#code=the-code");
  const { user, section } = await openUser("Pending");

  await user.click(section.getByRole("button", { name: "Invite" }));

  const dialog = within(await screen.findByRole("dialog"));
  expect(
    dialog.getByText("This link only works on the server"),
  ).toBeInTheDocument();
  expect(
    dialog.queryByRole("link", { name: /server settings/ }),
  ).not.toBeInTheDocument();
});

test("a LAN link has no loopback warning", async () => {
  inviteUrl("http://192.168.1.20:8000/invite#code=the-code");
  const { user, section } = await openUser("Pending");

  await user.click(section.getByRole("button", { name: "Invite" }));

  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByLabelText("Invite link")).toHaveValue(
    "http://192.168.1.20:8000/invite#code=the-code",
  );
  expect(
    dialog.queryByText("This link only works on the server"),
  ).not.toBeInTheDocument();
});

test("the owner has no invite button", async () => {
  const { section } = await openUser("Owner");

  expect(
    section.queryByRole("button", { name: /invite/i }),
  ).not.toBeInTheDocument();
});

test("a disabled user's invite button is greyed out", async () => {
  const { section } = await openUser("Gone");

  expect(section.getByRole("button", { name: "Re-invite" })).toBeDisabled();
  expect(
    section.getByText("Enable this user to invite them."),
  ).toBeInTheDocument();
});

test("re-inviting an active user confirms first", async () => {
  const { user, section } = await openUser("Kid");

  await user.click(section.getByRole("button", { name: "Re-invite" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText(/replaces it/)).toBeInTheDocument();
  await user.click(dialog.getByRole("button", { name: "Cancel" }));

  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(requests).toEqual([]);

  await user.click(section.getByRole("button", { name: "Re-invite" }));
  await confirm(user, "Re-invite");

  expect(await screen.findByLabelText("Invite link")).toBeInTheDocument();
  expect(requests).toEqual(["POST 2 invites"]);
});

test("replacing an open invite confirms first", async () => {
  store.users[2].open_invite_expires_at = "2026-02-01T00:00:00.000Z";
  const { user, section } = await openUser("Pending");

  await user.click(section.getByRole("button", { name: "Invite" }));

  const dialog = within(await screen.findByRole("dialog"));
  expect(
    dialog.getByText("The open invite's link will stop working."),
  ).toBeInTheDocument();
});

test("revoke confirms, then removes the open invite", async () => {
  store.users[2].open_invite_expires_at = "2026-02-01T00:00:00.000Z";
  const { user, section } = await openUser("Pending");

  await user.click(section.getByRole("button", { name: "Revoke invite" }));
  await confirm(user, "Revoke invite");

  expect(await screen.findByText("Invite revoked.")).toBeInTheDocument();
  await waitFor(() =>
    expect(section.queryByText("Open invite expires")).not.toBeInTheDocument(),
  );
  expect(requests).toEqual(["DELETE 3 invites"]);
});

test("unlock refreshes the user", async () => {
  const { user, section } = await openUser("Kid");
  expect(
    section.getByText("Locked after too many failed logins."),
  ).toBeInTheDocument();

  await user.click(section.getByRole("button", { name: "Unlock" }));

  await waitFor(() =>
    expect(
      section.queryByText("Locked after too many failed logins."),
    ).not.toBeInTheDocument(),
  );
  expect(store.users[1].locked).toBe(false);
  expect(screen.getByText("Unlocked.")).toBeInTheDocument();
});

test("log out everywhere confirms first", async () => {
  const { user, section } = await openUser("Kid");

  await user.click(section.getByRole("button", { name: "Log out everywhere" }));
  await confirm(user, "Log out everywhere");

  expect(await screen.findByText("Logged out everywhere.")).toBeInTheDocument();
  expect(requests).toEqual(["POST 2 logout-all"]);
});

test("for yourself, log out everywhere points to the account page", async () => {
  const { section } = await openUser("Owner");

  expect(
    section.queryByRole("button", { name: "Log out everywhere" }),
  ).not.toBeInTheDocument();
  expect(
    section.getByRole("link", { name: "Go to your account page" }),
  ).toHaveAttribute("href", "/account");
});

test("a failed action shows the error", async () => {
  server.use(
    http.post("*/api/users/:id/unlock", () =>
      HttpResponse.json(
        { code: "invalid_request", message: "nope" },
        { status: 422 },
      ),
    ),
  );
  const { user, section } = await openUser("Kid");

  await user.click(section.getByRole("button", { name: "Unlock" }));

  expect(await screen.findByText("nope")).toBeInTheDocument();
});
