import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { notifications } from "@mantine/notifications";
import { afterEach, beforeEach, expect, test } from "vitest";
import { App } from "../../../App";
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
import { LocationDisplay } from "../../LocationDisplay";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

let store: UsersStore;
let detailRequests: string[];
let patches: unknown[];

beforeEach(() => {
  store = createUsersStore([
    userDetailFixture(),
    userDetailFixture({
      id: 2,
      display_name: "Kid",
      email: "kid@example.com",
      is_owner: false,
      login: { provider: "local", username: "kid", label: null },
    }),
    userDetailFixture({
      id: 3,
      display_name: "Pending",
      is_owner: false,
      status: "pending",
      login: null,
    }),
  ]);
  detailRequests = [];
  patches = [];
  server.use(
    // These return nothing, so MSW falls through to the store's handlers.
    http.get("*/api/users/:id", ({ params }) => {
      detailRequests.push(String(params.id));
    }),
    http.patch("*/api/users/:id", async ({ request }) => {
      patches.push(await request.clone().json());
    }),
    ...usersHandlers(store),
    ...permissionsHandlers(createPermissionsStore()),
  );
});

// Mantine keeps notifications in a module-level store that outlives a render.
afterEach(() => {
  notifications.clean();
});

function renderUsers(route = "/users") {
  return renderWithProviders(
    <>
      <App />
      <LocationDisplay />
    </>,
    { route },
  );
}

const location = () => screen.getByTestId("location");
const panel = (name: string) => screen.findByRole("region", { name });

async function openKid() {
  const view = renderUsers();
  await view.user.click(await screen.findByRole("link", { name: /Kid/ }));
  return { ...view, kid: within(await panel("Kid")) };
}

async function expectClosed() {
  await waitFor(() =>
    expect(screen.queryByRole("region")).not.toBeInTheDocument(),
  );
}

test("clicking a row opens that user without leaving /users", async () => {
  const { kid } = await openKid();

  expect(kid.getByText("Active")).toBeInTheDocument();
  expect(kid.getByLabelText(/Display name/)).toHaveValue("Kid");
  expect(kid.getByLabelText(/Email/)).toHaveValue("kid@example.com");
  expect(location()).toHaveTextContent(/^\/users$/);
});

test("clicking another row switches the open user", async () => {
  const { user } = await openKid();

  await user.click(screen.getByRole("link", { name: /Pending/ }));

  const pending = within(await panel("Pending"));
  expect(pending.getByLabelText(/Display name/)).toHaveValue("Pending");
  expect(screen.queryByRole("region", { name: "Kid" })).not.toBeInTheDocument();
  expect(location()).toHaveTextContent(/^\/users$/);
});

test("the close button closes it", async () => {
  const { user, kid } = await openKid();

  await user.click(kid.getByRole("button", { name: "Close" }));

  await expectClosed();
  expect(location()).toHaveTextContent(/^\/users$/);
});

test("Escape closes it", async () => {
  const { user } = await openKid();

  await user.keyboard("{Escape}");

  await expectClosed();
});

test("Escape in a modal above it closes only the modal", async () => {
  const { user } = await openKid();
  await user.click(screen.getByRole("button", { name: "Add user" }));
  await screen.findByRole("dialog");

  await user.keyboard("{Escape}");

  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(screen.getByRole("region", { name: "Kid" })).toBeInTheDocument();
});

test("a /users/:id link becomes /users with that user open", async () => {
  renderUsers("/users/2");

  expect(await panel("Kid")).toBeInTheDocument();
  expect(location()).toHaveTextContent(/^\/users$/);
});

test("an unknown id goes to /users without opening anything", async () => {
  renderUsers("/users/99");

  await screen.findByRole("link", { name: /Kid/ });
  await waitFor(() => expect(detailRequests).toEqual(["99"]));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.queryByRole("region")).not.toBeInTheDocument();
  expect(location()).toHaveTextContent(/^\/users$/);
});

test("an id that isn't a number isn't looked up", async () => {
  renderUsers("/users/abc");

  await screen.findByRole("link", { name: /Kid/ });
  expect(location()).toHaveTextContent(/^\/users$/);
  expect(screen.queryByRole("region")).not.toBeInTheDocument();
  expect(detailRequests).toEqual([]);
});

test("Save is off until a field really changes", async () => {
  const { user, kid } = await openKid();
  const save = kid.getByRole("button", { name: "Save" });
  expect(save).toBeDisabled();

  await user.type(kid.getByLabelText(/Display name/), "  ");
  expect(save).toBeDisabled();

  await user.type(kid.getByLabelText(/Display name/), "do");
  expect(save).toBeEnabled();
});

test("Save sends only the changed field and shows the result", async () => {
  const { user, kid } = await openKid();

  await user.clear(kid.getByLabelText(/Display name/));
  await user.type(kid.getByLabelText(/Display name/), "Kiddo ");
  await user.click(kid.getByRole("button", { name: "Save" }));

  const renamed = within(await panel("Kiddo"));
  expect(patches).toEqual([{ display_name: "Kiddo" }]);
  expect(await screen.findByText("Saved.")).toBeInTheDocument();
  expect(renamed.getByLabelText(/Display name/)).toHaveValue("Kiddo");
  expect(renamed.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(
    await screen.findByRole("link", { name: /Kiddo/ }),
  ).toBeInTheDocument();
});

test("clearing the email sends null", async () => {
  const { user, kid } = await openKid();

  await user.clear(kid.getByLabelText(/Email/));
  await user.click(kid.getByRole("button", { name: "Save" }));

  await screen.findByText("Saved.");
  expect(patches).toEqual([{ email: null }]);
  expect(store.users[1].email).toBeNull();
});

test("a server error on a field shows under it", async () => {
  server.use(
    http.patch("*/api/users/:id", () =>
      HttpResponse.json(
        {
          code: "invalid_request",
          message: "must be an email address",
          field: "email",
        },
        { status: 422 },
      ),
    ),
  );
  const { user, kid } = await openKid();

  await user.clear(kid.getByLabelText(/Email/));
  await user.type(kid.getByLabelText(/Email/), "odd@example.com");
  await user.click(kid.getByRole("button", { name: "Save" }));

  expect(await kid.findByText("must be an email address")).toBeInTheDocument();
  expect(kid.getByLabelText(/Email/)).toHaveValue("odd@example.com");
});
