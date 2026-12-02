import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useLocation } from "react-router";
import { beforeEach, expect, test } from "vitest";
import { App } from "../../../App";
import { meErrorHandler, meHandler, userFixture } from "../../handlers/me";
import {
  createInvitesStore,
  invitesHandlers,
  type InvitesStore,
} from "../../handlers/invites";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

const CODE = "abc_DEF-123";
const PASSWORD = "a-long-enough-password";

let store: InvitesStore;
let checked: unknown[];
let redeemed: unknown[];

beforeEach(() => {
  store = createInvitesStore({ [CODE]: "Kid" }, ["owner"]);
  checked = [];
  redeemed = [];
  let loggedInAs: string | null = null;
  store.onRedeem = (username) => {
    loggedInAs = username;
  };
  server.use(
    http.get("*/api/me", () =>
      loggedInAs === null
        ? HttpResponse.json(
            { code: "unauthorized", message: "authentication required" },
            { status: 401 },
          )
        : HttpResponse.json(
            userFixture(
              {},
              {
                display_name: "Kid",
                login: { provider: "local", username: loggedInAs, label: null },
              },
            ),
          ),
    ),
    // These return nothing, so MSW falls through to the store's handlers.
    http.post("*/api/invites/check", async ({ request }) => {
      checked.push(await request.clone().json());
    }),
    http.post("*/api/invites/redeem", async ({ request }) => {
      redeemed.push(await request.clone().json());
    }),
    ...invitesHandlers(store),
  );
});

function FullLocation() {
  const { pathname, search, hash } = useLocation();
  return <output data-testid="location">{pathname + search + hash}</output>;
}

function renderInvite(route = `/invite#code=${CODE}`) {
  return renderWithProviders(
    <>
      <App />
      <FullLocation />
    </>,
    { route },
  );
}

const location = () => screen.getByTestId("location");

async function fill(
  user: ReturnType<typeof renderInvite>["user"],
  values: { username?: string; password?: string; confirm?: string } = {},
) {
  const { username = "kid", password = PASSWORD } = values;
  const confirm = values.confirm ?? password;
  await screen.findByRole("heading", { name: "Welcome, Kid" });
  if (username) await user.type(screen.getByLabelText(/Username/), username);
  if (password) {
    await user.type(screen.getByLabelText(/^Password/), password);
  }
  if (confirm) {
    await user.type(screen.getByLabelText(/Confirm password/), confirm);
  }
  await user.click(screen.getByRole("button", { name: "Create login" }));
}

test("reads the code from the fragment, then strips it", async () => {
  renderInvite();

  expect(
    await screen.findByRole("heading", { name: "Welcome, Kid" }),
  ).toBeInTheDocument();
  expect(checked).toEqual([{ code: CODE }]);
  expect(location()).toHaveTextContent(/^\/invite$/);
});

test("a logged-out visitor stays on the page", async () => {
  server.use(meErrorHandler(401, "unauthorized"));
  renderInvite();

  await screen.findByRole("heading", { name: "Welcome, Kid" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(location()).toHaveTextContent(/^\/invite$/);
  expect(screen.queryByText(/You're logged in as/)).not.toBeInTheDocument();
});

test("an invalid code shows the invalid message", async () => {
  renderInvite("/invite#code=nope");

  expect(
    await screen.findByRole("heading", { name: "Invite not valid" }),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText(/Username/)).not.toBeInTheDocument();
});

test("no code shows the invalid message without asking the server", async () => {
  renderInvite("/invite");

  expect(
    await screen.findByRole("heading", { name: "Invite not valid" }),
  ).toBeInTheDocument();
  expect(checked).toEqual([]);
});

test("the username is lowercased as it's typed", async () => {
  const { user } = renderInvite();
  await screen.findByRole("heading", { name: "Welcome, Kid" });

  await user.type(screen.getByLabelText(/Username/), "KiD.One");

  expect(screen.getByLabelText(/Username/)).toHaveValue("kid.one");
});

test.each([
  [{ username: "ab" }, /Use 3 to 32 characters: a-z/],
  [{ username: "kid one" }, /Use 3 to 32 characters: a-z/],
  [{ username: "kid!" }, /Use 3 to 32 characters: a-z/],
  [{ password: "too-short", confirm: "too-short" }, /Use 12 to 128 characters/],
  [{ confirm: "not-the-same-password" }, /The passwords don't match/],
])("rejects %o before sending", async (values, message) => {
  const { user } = renderInvite();

  await fill(user, values);

  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(redeemed).toEqual([]);
});

test("a taken username shows on the username field", async () => {
  const { user } = renderInvite();

  await fill(user, { username: "owner" });

  expect(
    await screen.findByText("That username is taken."),
  ).toBeInTheDocument();
  expect(screen.getByLabelText(/Username/)).toHaveAttribute(
    "aria-invalid",
    "true",
  );
});

test("redeeming sends the trimmed username and goes home logged in", async () => {
  const { user, queryClient } = renderInvite();

  await fill(user, { username: "  kid  " });

  await waitFor(() => expect(location()).toHaveTextContent(/^\/devices$/));
  expect(redeemed).toEqual([
    { code: CODE, username: "kid", password: PASSWORD },
  ]);
  expect(JSON.stringify(queryClient.getMutationCache().getAll())).not.toContain(
    CODE,
  );
  expect(
    await screen.findByRole("heading", { name: "Devices" }),
  ).toBeInTheDocument();
});

test("someone logged in is told it switches accounts", async () => {
  server.use(meHandler());
  renderInvite();

  expect(
    await screen.findByText(/You're logged in as Owner/),
  ).toBeInTheDocument();
});

test("a code that stops working mid-form shows the invalid message", async () => {
  const { user } = renderInvite();
  await screen.findByRole("heading", { name: "Welcome, Kid" });
  store.codes.clear();

  await fill(user);

  expect(
    await screen.findByRole("heading", { name: "Invite not valid" }),
  ).toBeInTheDocument();
});
