import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { expect, test } from "vitest";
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
import { LocationDisplay } from "../../LocationDisplay";
import { renderWithProviders } from "../../render";
import { server } from "../../server";
import { USERS_PAGE_SIZE } from "../../../features/users/UsersPage";

function mixedStore() {
  return createUsersStore([
    userDetailFixture({ display_name: "Alice" }),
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
      login: { provider: "local", username: "gone", label: null },
    }),
  ]);
}

/** Records each list request's query string. */
function serveUsers(store: UsersStore) {
  const queries: URLSearchParams[] = [];
  server.use(
    // Returns nothing, so MSW falls through to the store's handler.
    http.get("*/api/users", ({ request }) => {
      queries.push(new URL(request.url).searchParams);
    }),
    ...usersHandlers(store),
    ...permissionsHandlers(createPermissionsStore()),
  );
  return queries;
}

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

async function card(name: string) {
  return within(await screen.findByRole("link", { name: new RegExp(name) }));
}

test("rows show the owner, status and lock badges", async () => {
  serveUsers(mixedStore());
  renderUsers();

  const alice = await card("Alice");
  expect(alice.getByText("Owner")).toBeInTheDocument();
  expect(alice.getByText("Active")).toBeInTheDocument();
  expect(alice.getByText("owner")).toBeInTheDocument();
  expect(alice.queryByRole("img", { name: "Locked" })).not.toBeInTheDocument();

  const kid = await card("Kid");
  expect(kid.queryByText("Owner")).not.toBeInTheDocument();
  expect(kid.getByRole("img", { name: "Locked" })).toBeInTheDocument();

  const pending = await card("Pending");
  expect(pending.getByText("No login")).toBeInTheDocument();
  expect(pending.getAllByText("Pending")).toHaveLength(2);
  expect(pending.getByText("Never")).toBeInTheDocument();

  const gone = await card("Gone");
  expect(gone.getByText("Disabled")).toBeInTheDocument();

  expect(screen.getByRole("link", { name: /Kid/ })).toHaveAttribute(
    "href",
    "/users/2",
  );
  expect(
    screen.queryByRole("navigation", { name: "Pages" }),
  ).not.toBeInTheDocument();
});

test("adding a user opens them in the panel", async () => {
  const store = mixedStore();
  serveUsers(store);
  const { user } = renderUsers();

  await user.click(await screen.findByRole("button", { name: "Add user" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText(/Display name/), "  New kid ");
  await user.type(dialog.getByLabelText(/Email/), "new@example.com");
  await user.click(dialog.getByRole("button", { name: "Add user" }));

  expect(
    await screen.findByRole("region", { name: "New kid" }),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(location()).toHaveTextContent(/^\/users$/);
  expect(store.users.at(-1)).toMatchObject({
    id: 5,
    display_name: "New kid",
    email: "new@example.com",
  });
});

test("the form checks the fields before sending", async () => {
  serveUsers(mixedStore());
  const created: unknown[] = [];
  server.use(
    http.post("*/api/users", ({ request }) => {
      created.push(request);
    }),
  );
  const { user } = renderUsers();

  await user.click(await screen.findByRole("button", { name: "Add user" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText(/Display name/), "   ");
  await user.type(dialog.getByLabelText(/Email/), "a@b@c");
  await user.click(dialog.getByRole("button", { name: "Add user" }));

  expect(
    await dialog.findByText("Use 1 to 64 characters."),
  ).toBeInTheDocument();
  expect(
    dialog.getByText("Enter an email address, like name@example.com."),
  ).toBeInTheDocument();
  expect(created).toEqual([]);
});

test("a server error on a field shows under that field", async () => {
  serveUsers(mixedStore());
  server.use(
    http.post("*/api/users", () =>
      HttpResponse.json(
        {
          code: "invalid_request",
          message: "must not contain line breaks or control characters",
          field: "display_name",
        },
        { status: 422 },
      ),
    ),
  );
  const { user } = renderUsers();

  await user.click(await screen.findByRole("button", { name: "Add user" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText(/Display name/), "Kid");
  await user.click(dialog.getByRole("button", { name: "Add user" }));

  expect(
    await dialog.findByText(
      "must not contain line breaks or control characters",
    ),
  ).toBeInTheDocument();
  expect(dialog.getByLabelText(/Display name/)).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(location()).toHaveTextContent(/^\/users$/);
});

test("without users.manage the page is hidden and nothing is fetched", async () => {
  // No users handlers: a list request would fail the test.
  server.use(meHandler(userFixture()));
  renderUsers();

  expect(
    await screen.findByRole("heading", { level: 1, name: "No permission" }),
  ).toBeInTheDocument();
});

function manyUsers(count: number) {
  return createUsersStore(
    Array.from({ length: count }, (_, i) =>
      userDetailFixture({
        id: i + 1,
        display_name: `User ${String(i + 1).padStart(2, "0")}`,
        is_owner: i === 0,
      }),
    ),
  );
}

test("page 2 asks for the next offset and goes in the URL", async () => {
  const queries = serveUsers(manyUsers(USERS_PAGE_SIZE + 1));
  const { user } = renderUsers();

  const pages = within(
    await screen.findByRole("navigation", { name: "Pages" }),
  );
  await user.click(pages.getByRole("button", { name: "2" }));

  expect(await screen.findByRole("link", { name: /User 51/ })).toBeVisible();
  expect(location()).toHaveTextContent("/users?page=2");
  expect(queries.map((query) => query.get("offset"))).toEqual(["0", "50"]);
  expect(queries.at(-1)?.get("limit")).toBe(String(USERS_PAGE_SIZE));
  expect(
    screen.queryByRole("link", { name: /User 01/ }),
  ).not.toBeInTheDocument();
});

test("?page in the URL picks the page", async () => {
  const queries = serveUsers(manyUsers(USERS_PAGE_SIZE + 1));
  renderUsers("/users?page=2");

  expect(await screen.findByRole("link", { name: /User 51/ })).toBeVisible();
  expect(queries[0].get("offset")).toBe("50");
});

test("a page past the end is replaced by the last page", async () => {
  const queries = serveUsers(manyUsers(USERS_PAGE_SIZE + 1));
  renderUsers("/users?page=9");

  expect(await screen.findByRole("link", { name: /User 51/ })).toBeVisible();
  expect(location()).toHaveTextContent("/users?page=2");
  expect(queries.map((query) => query.get("offset"))).toEqual(["400", "50"]);
});

test.each(["0", "-1", "abc", "1.5"])("?page=%s is page 1", async (page) => {
  const queries = serveUsers(mixedStore());
  renderUsers(`/users?page=${page}`);

  await card("Alice");
  expect(queries.map((query) => query.get("offset"))).toEqual(["0"]);
});

/** The listed users' ids, in order. */
function listedIds() {
  return screen
    .getAllByRole("link")
    .map((link) => link.getAttribute("href") ?? "")
    .filter((href) => href.startsWith("/users/"))
    .map((href) => Number(href.slice("/users/".length)));
}

const [ALICE, KID, PENDING, GONE] = [1, 2, 3, 4];

test("the default order is by id and the request says so", async () => {
  const queries = serveUsers(mixedStore());
  renderUsers();

  await card("Gone");
  expect(listedIds()).toEqual([ALICE, KID, PENDING, GONE]);
  expect(queries[0].get("sort")).toBe("id");
  expect(queries[0].get("order")).toBe("asc");
  expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue(
    "Default order",
  );
});

test("sorting goes in the URL, asks the server and goes back to page 1", async () => {
  const queries = serveUsers(manyUsers(USERS_PAGE_SIZE + 1));
  const { user } = renderUsers("/users?page=2");
  await screen.findByRole("link", { name: /User 51/ });

  await user.click(screen.getByRole("combobox", { name: "Sort by" }));
  await user.click(await screen.findByRole("option", { name: "Name" }));
  await user.click(screen.getByRole("button", { name: "Ascending" }));

  await screen.findByRole("button", { name: "Descending" });
  expect(location()).toHaveTextContent(
    /^\/users\?sort=display_name&order=desc$/,
  );
  expect(await screen.findByRole("link", { name: /User 51/ })).toBeVisible();
  expect(listedIds()[0]).toBe(51);
  const last = queries.at(-1);
  expect(last?.get("sort")).toBe("display_name");
  expect(last?.get("order")).toBe("desc");
  expect(last?.get("offset")).toBe("0");
});

test("last login starts newest first", async () => {
  const store = mixedStore();
  store.users[1].last_login_at = "2026-03-01T00:00:00.000Z";
  const queries = serveUsers(store);
  const { user } = renderUsers();
  await card("Gone");

  await user.click(screen.getByRole("combobox", { name: "Sort by" }));
  await user.click(await screen.findByRole("option", { name: "Last login" }));

  await waitFor(() => expect(listedIds()[0]).toBe(KID));
  expect(listedIds()).toEqual([KID, GONE, ALICE, PENDING]);
  expect(location()).toHaveTextContent(
    /^\/users\?sort=last_login_at&order=desc$/,
  );
  expect(queries.at(-1)?.get("order")).toBe("desc");
});

test("?sort and ?order in the URL are sent", async () => {
  const queries = serveUsers(mixedStore());
  renderUsers("/users?sort=display_name&order=desc");

  await card("Alice");
  expect(listedIds()).toEqual([PENDING, KID, GONE, ALICE]);
  expect(queries[0].get("sort")).toBe("display_name");
  expect(queries[0].get("order")).toBe("desc");
});
