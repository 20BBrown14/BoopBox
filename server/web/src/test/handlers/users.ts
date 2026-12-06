import { http, HttpResponse } from "msw";
import type { components } from "../../api/schema";
import { sortRows } from "./sort";

type UserDetail = components["schemas"]["UserDetailOut"];
type UserOut = components["schemas"]["UserOut"];
type UserPage = components["schemas"]["UserPage"];
type UserCreate = components["schemas"]["UserCreate"];
type UserUpdate = components["schemas"]["UserUpdate"];
type InviteOut = components["schemas"]["InviteOut"];

interface ErrorBody {
  code: string;
  message: string;
  field?: string;
}

type IdParams = { id: string };

const DEFAULT_LIMIT = 50;
const INVITE_DAYS = 7;
export const INVITE_BASE_URL = "http://boopbox.local:8000";

/** The owner, unless overridden. */
export function userDetailFixture(
  overrides: Partial<UserDetail> = {},
): UserDetail {
  return {
    id: 1,
    display_name: "Owner",
    email: null,
    is_owner: true,
    status: "active",
    login: { provider: "local", username: "owner", label: null },
    last_login_at: "2026-01-02T03:04:05.000Z",
    locked: false,
    created_at: "2026-01-01T00:00:00.000Z",
    open_invite_expires_at: null,
    ...overrides,
  };
}

export interface UsersStore {
  users: UserDetail[];
  nextId: number;
  invitesIssued: number;
}

export function createUsersStore(
  users: UserDetail[] = [userDetailFixture()],
): UsersStore {
  return {
    users: users.map((user) => ({ ...user })),
    nextId: Math.max(0, ...users.map((user) => user.id)) + 1,
    invitesIssued: 0,
  };
}

function error(status: number, code: string, message: string, field?: string) {
  return HttpResponse.json<ErrorBody>(
    { code, message, ...(field === undefined ? {} : { field }) },
    { status },
  );
}

const notFound = () => error(404, "not_found", "not found");
const invalid = (message: string, field?: string) =>
  error(422, "invalid_request", message, field);

function summary(user: UserDetail): UserOut {
  const { open_invite_expires_at: _, ...rest } = user;
  return rest;
}

function statusOf(user: UserDetail, disabled: boolean): UserDetail["status"] {
  if (disabled) return "disabled";
  return user.login === null ? "pending" : "active";
}

function displayNameProblem(value: string): string | undefined {
  const length = [...value].length;
  return length < 1 || length > 64 ? "must be 1 to 64 characters" : undefined;
}

function cleanEmail(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim();
  return value === "" ? null : value;
}

function emailProblem(value: string | null): string | undefined {
  return value !== null && value.split("@").length !== 2
    ? "must contain one @"
    : undefined;
}

/** Install with `server.use(...usersHandlers(store))`. */
export function usersHandlers(store: UsersStore = createUsersStore()) {
  const find = (id: string) =>
    store.users.find((user) => user.id === Number(id));

  return [
    http.get<never, never, UserPage>("*/api/users", ({ request }) => {
      const query = new URL(request.url).searchParams;
      const limit = Number(query.get("limit") ?? DEFAULT_LIMIT);
      const offset = Number(query.get("offset") ?? 0);
      const sorted = sortRows(store.users, query, {
        display_name: (user) => user.display_name.toLowerCase(),
        last_login_at: (user) => user.last_login_at,
      });
      return HttpResponse.json({
        items: sorted.slice(offset, offset + limit).map(summary),
        total: sorted.length,
        limit,
        offset,
      });
    }),

    http.post<never, UserCreate, UserDetail | ErrorBody>(
      "*/api/users",
      async ({ request }) => {
        const body = await request.json();
        const displayName = body.display_name.trim();
        const email = cleanEmail(body.email);
        const nameProblem = displayNameProblem(displayName);
        if (nameProblem) return invalid(nameProblem, "display_name");
        const mailProblem = emailProblem(email);
        if (mailProblem) return invalid(mailProblem, "email");
        const user = userDetailFixture({
          id: store.nextId++,
          display_name: displayName,
          email,
          is_owner: false,
          status: "pending",
          login: null,
          last_login_at: null,
          created_at: new Date().toISOString(),
        });
        store.users.push(user);
        return HttpResponse.json(user, { status: 201 });
      },
    ),

    http.get<IdParams, never, UserDetail | ErrorBody>(
      "*/api/users/:id",
      ({ params }) => {
        const user = find(params.id);
        return user ? HttpResponse.json(user) : notFound();
      },
    ),

    http.patch<IdParams, UserUpdate, UserDetail | ErrorBody>(
      "*/api/users/:id",
      async ({ params, request }) => {
        const user = find(params.id);
        if (!user) return notFound();
        const body = await request.json();
        const changes: Partial<UserDetail> = {};
        if (body.display_name !== undefined) {
          const displayName = body.display_name.trim();
          const problem = displayNameProblem(displayName);
          if (problem) return invalid(problem, "display_name");
          changes.display_name = displayName;
        }
        if ("email" in body) {
          const email = cleanEmail(body.email);
          const problem = emailProblem(email);
          if (problem) return invalid(problem, "email");
          changes.email = email;
        }
        if (body.disabled !== undefined) {
          if (body.disabled && user.is_owner) {
            return invalid("the owner can't be disabled", "disabled");
          }
          changes.status = statusOf(user, body.disabled);
        }
        Object.assign(user, changes);
        return HttpResponse.json(user);
      },
    ),

    http.delete<IdParams, never, ErrorBody>("*/api/users/:id", ({ params }) => {
      const user = find(params.id);
      if (!user) return notFound();
      if (user.is_owner) return invalid("the owner can't be deleted");
      store.users = store.users.filter((other) => other !== user);
      return new HttpResponse(null, { status: 204 });
    }),

    http.post<IdParams, never, InviteOut | ErrorBody>(
      "*/api/users/:id/invites",
      ({ params }) => {
        const user = find(params.id);
        if (!user) return notFound();
        if (user.is_owner) return invalid("the owner can't be invited");
        if (user.status === "disabled") {
          return invalid("enable the user before inviting them");
        }
        const expiresAt = new Date(
          Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000,
        ).toISOString();
        const code = `invite-code-${user.id}-${++store.invitesIssued}`;
        user.open_invite_expires_at = expiresAt;
        return HttpResponse.json(
          {
            code,
            url: `${INVITE_BASE_URL}/invite#code=${code}`,
            expires_at: expiresAt,
          },
          { status: 201, headers: { "Cache-Control": "no-store" } },
        );
      },
    ),

    http.delete<IdParams, never, ErrorBody>(
      "*/api/users/:id/invites",
      ({ params }) => {
        const user = find(params.id);
        if (!user) return notFound();
        user.open_invite_expires_at = null;
        return new HttpResponse(null, { status: 204 });
      },
    ),

    http.post<IdParams, never, ErrorBody>(
      "*/api/users/:id/unlock",
      ({ params }) => {
        const user = find(params.id);
        if (!user) return notFound();
        user.locked = false;
        return new HttpResponse(null, { status: 204 });
      },
    ),

    http.post<IdParams, never, ErrorBody>(
      "*/api/users/:id/logout-all",
      ({ params }) =>
        find(params.id) ? new HttpResponse(null, { status: 204 }) : notFound(),
    ),
  ];
}
