import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, test } from "vitest";
import { queryKeys } from "../../../api/queryKeys";
import { createTestQueryClient } from "../../render";
import { server } from "../../server";
import {
  createUsersStore,
  userDetailFixture,
  usersHandlers,
  type UsersStore,
} from "../../handlers/users";
import {
  useCreateUser,
  useDeleteUser,
  useIssueInvite,
  useLogOutUserEverywhere,
  useRevokeInvites,
  useUnlockUser,
  useUpdateUser,
  useUser,
  type UserDetail,
  type UserPage,
  useUsers,
} from "../../../features/users/api";

const PAGE = { limit: 50, offset: 0 };
const OTHER_PAGE = { limit: 50, offset: 50 };
const KID = 2;
const PENDING = 3;

let store: UsersStore;

beforeEach(() => {
  store = createUsersStore([
    userDetailFixture(),
    userDetailFixture({
      id: KID,
      display_name: "Kid",
      is_owner: false,
      login: { provider: "local", username: "kid", label: null },
      locked: true,
      open_invite_expires_at: "2026-02-01T00:00:00.000Z",
    }),
    userDetailFixture({
      id: PENDING,
      display_name: "Pending",
      is_owner: false,
      status: "pending",
      login: null,
      last_login_at: null,
    }),
  ]);
  server.use(...usersHandlers(store));
});

function renderHooks<T>(hook: () => T, queryClient = createTestQueryClient()) {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
  }
  const view = renderHook(hook, { wrapper: Wrapper });
  return { ...view, queryClient };
}

function updateCount(queryClient: QueryClient, key: readonly unknown[]) {
  return queryClient.getQueryState(key)?.dataUpdateCount ?? 0;
}

test("useUsers asks for the page in the given order and returns it", async () => {
  const { result } = renderHooks(() =>
    useUsers({ limit: 2, offset: 1, sort: "display_name", order: "desc" }),
  );
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data).toMatchObject({ total: 3, limit: 2, offset: 1 });
  expect(result.current.data?.items.map((user) => user.display_name)).toEqual([
    "Owner",
    "Kid",
  ]);
});

test("useUser returns the detail, including the open invite", async () => {
  const { result } = renderHooks(() => useUser(KID));
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data?.open_invite_expires_at).toBe(
    "2026-02-01T00:00:00.000Z",
  );
});

const mutations: [string, () => () => Promise<unknown>][] = [
  [
    "useCreateUser",
    () => {
      const { mutateAsync } = useCreateUser();
      return () => mutateAsync({ display_name: "New" });
    },
  ],
  [
    "useUpdateUser",
    () => {
      const { mutateAsync } = useUpdateUser(KID);
      return () => mutateAsync({ display_name: "Renamed" });
    },
  ],
  [
    "useIssueInvite",
    () => {
      const { mutateAsync } = useIssueInvite(KID);
      return () => mutateAsync();
    },
  ],
  [
    "useRevokeInvites",
    () => {
      const { mutateAsync } = useRevokeInvites(KID);
      return () => mutateAsync();
    },
  ],
  [
    "useUnlockUser",
    () => {
      const { mutateAsync } = useUnlockUser(KID);
      return () => mutateAsync();
    },
  ],
  [
    "useLogOutUserEverywhere",
    () => {
      const { mutateAsync } = useLogOutUserEverywhere(KID);
      return () => mutateAsync();
    },
  ],
  [
    "useDeleteUser",
    () => {
      const { mutateAsync } = useDeleteUser(PENDING);
      return () => mutateAsync();
    },
  ],
];

test.each(mutations)(
  "%s refetches the users before it resolves and invalidates other pages",
  async (_, useRun) => {
    const { result, queryClient } = renderHooks(() => ({
      list: useUsers(PAGE),
      detail: useUser(KID),
      run: useRun(),
    }));
    queryClient.setQueryData(queryKeys.users.list(OTHER_PAGE), {
      items: [],
      total: 3,
      ...OTHER_PAGE,
    });
    await waitFor(() => {
      expect(result.current.list.isSuccess).toBe(true);
      expect(result.current.detail.isSuccess).toBe(true);
    });
    const listKey = queryKeys.users.list(PAGE);
    const detailKey = queryKeys.users.detail(KID);
    const before = [
      updateCount(queryClient, listKey),
      updateCount(queryClient, detailKey),
    ];

    await act(() => result.current.run());

    expect(updateCount(queryClient, listKey)).toBe(before[0] + 1);
    expect(updateCount(queryClient, detailKey)).toBe(before[1] + 1);
    expect(
      queryClient.getQueryState(queryKeys.users.list(OTHER_PAGE))
        ?.isInvalidated,
    ).toBe(true);
  },
);

test("mutations resolve with their change already in the cache", async () => {
  const { result, queryClient } = renderHooks(() => ({
    list: useUsers(PAGE),
    detail: useUser(KID),
    update: useUpdateUser(KID),
    unlock: useUnlockUser(KID),
  }));
  await waitFor(() => expect(result.current.detail.isSuccess).toBe(true));

  await act(() => result.current.update.mutateAsync({ display_name: "Kiddo" }));
  await act(() => result.current.unlock.mutateAsync());

  expect(
    queryClient.getQueryData<UserDetail>(queryKeys.users.detail(KID)),
  ).toMatchObject({ display_name: "Kiddo", locked: false });
  expect(
    queryClient
      .getQueryData<UserPage>(queryKeys.users.list(PAGE))
      ?.items.map((user) => user.display_name),
  ).toContain("Kiddo");
});

test("deleting the user on screen doesn't refetch them", async () => {
  const { result, queryClient } = renderHooks(() => ({
    list: useUsers(PAGE),
    detail: useUser(PENDING),
    remove: useDeleteUser(PENDING),
  }));
  await waitFor(() => {
    expect(result.current.list.isSuccess).toBe(true);
    expect(result.current.detail.isSuccess).toBe(true);
  });
  const detailKey = queryKeys.users.detail(PENDING);
  const before = updateCount(queryClient, detailKey);

  await act(() => result.current.remove.mutateAsync());

  expect(
    queryClient.getQueryData<UserPage>(queryKeys.users.list(PAGE))?.total,
  ).toBe(2);
  expect(queryClient.getQueryState(detailKey)).toMatchObject({
    dataUpdateCount: before,
    isInvalidated: false,
    status: "success",
  });
});

test("deleting drops the user's cached detail when nothing shows it", async () => {
  const queryClient = createTestQueryClient();
  const detailKey = queryKeys.users.detail(PENDING);
  queryClient.setQueryData(detailKey, store.users[2]);
  const { result } = renderHooks(() => useDeleteUser(PENDING), queryClient);

  await act(() => result.current.mutateAsync());

  expect(queryClient.getQueryState(detailKey)).toBeUndefined();
});

function cacheText(queryClient: QueryClient): string {
  return JSON.stringify([
    queryClient
      .getQueryCache()
      .getAll()
      .map((query) => query.state),
    queryClient
      .getMutationCache()
      .getAll()
      .map((mutation) => mutation.state),
  ]);
}

test("the invite code is never cached and is gone after reset", async () => {
  const { result, queryClient } = renderHooks(() => ({
    detail: useUser(PENDING),
    issue: useIssueInvite(PENDING),
  }));
  await waitFor(() => expect(result.current.detail.isSuccess).toBe(true));

  const invite = await act(() => result.current.issue.mutateAsync());

  expect(invite.url).toContain(`#code=${invite.code}`);
  expect(
    queryClient.getQueryData<UserDetail>(queryKeys.users.detail(PENDING))
      ?.open_invite_expires_at,
  ).toBe(invite.expires_at);
  expect(
    JSON.stringify(
      queryClient
        .getQueryCache()
        .getAll()
        .map((query) => query.state),
    ),
  ).not.toContain(invite.code);

  act(() => result.current.issue.reset());

  await waitFor(() =>
    expect(cacheText(queryClient)).not.toContain(invite.code),
  );
  expect(queryClient.getMutationCache().getAll()).toEqual([]);
});
