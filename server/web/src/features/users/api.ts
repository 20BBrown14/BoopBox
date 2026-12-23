import {
  hashKey,
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api, bodyOf } from "../../api/client";
import { queryKeys, type UserListQuery } from "../../api/queryKeys";
import type { components } from "../../api/schema";
import { useSecretMutation } from "../../api/secretMutation";

export type User = components["schemas"]["UserOut"];
export type UserDetail = components["schemas"]["UserDetailOut"];
export type UserPage = components["schemas"]["UserPage"];
export type UserCreate = components["schemas"]["UserCreate"];
export type UserUpdate = components["schemas"]["UserUpdate"];
export type Invite = components["schemas"]["InviteOut"];
export type UserSort = components["schemas"]["UserSort"];

const userPath = (id: number) => ({ params: { path: { user_id: id } } });

/** Returned from onSuccess, so the mutation stays pending until the refetch. */
function useInvalidateUsers() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: queryKeys.users.all });
}

/** `enabled: false` waits, as for a picker that hasn't been opened yet. */
export function useUsers(query: UserListQuery, { enabled = true } = {}) {
  return useQuery({
    queryKey: queryKeys.users.list(query),
    queryFn: async () =>
      bodyOf(await api.GET("/api/users", { params: { query } })),
    // Keeps the current page on screen while the next one loads.
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useUser(id: number) {
  return useQuery({
    queryKey: queryKeys.users.detail(id),
    queryFn: async () =>
      bodyOf(await api.GET("/api/users/{user_id}", userPath(id))),
  });
}

export function useCreateUser() {
  const invalidate = useInvalidateUsers();
  return useMutation({
    mutationFn: async (body: UserCreate) =>
      bodyOf(await api.POST("/api/users", { body })),
    onSuccess: invalidate,
  });
}

export function useUpdateUser(id: number) {
  const invalidate = useInvalidateUsers();
  return useMutation({
    mutationFn: async (body: UserUpdate) =>
      bodyOf(
        await api.PATCH("/api/users/{user_id}", { ...userPath(id), body }),
      ),
    onSuccess: invalidate,
  });
}

export function useDeleteUser(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await api.DELETE("/api/users/{user_id}", userPath(id));
    },
    onSuccess: () => {
      // Refetching the deleted user would only 404 under the page that is
      // navigating away. Unobserved, it's dropped now; observed, it's left to
      // be garbage-collected once that page unmounts.
      const detail = queryKeys.users.detail(id);
      queryClient.removeQueries({
        queryKey: detail,
        exact: true,
        type: "inactive",
      });
      return queryClient.invalidateQueries({
        queryKey: queryKeys.users.all,
        predicate: (query) => query.queryHash !== hashKey(detail),
      });
    },
  });
}

/** The result holds the invite code: call `reset()` once it has been shown. */
export function useIssueInvite(id: number) {
  const invalidate = useInvalidateUsers();
  return useSecretMutation({
    mutationFn: async () =>
      bodyOf(await api.POST("/api/users/{user_id}/invites", userPath(id))),
    onSuccess: invalidate,
  });
}

export function useRevokeInvites(id: number) {
  const invalidate = useInvalidateUsers();
  return useMutation({
    mutationFn: async () => {
      await api.DELETE("/api/users/{user_id}/invites", userPath(id));
    },
    onSuccess: invalidate,
  });
}

export function useUnlockUser(id: number) {
  const invalidate = useInvalidateUsers();
  return useMutation({
    mutationFn: async () => {
      await api.POST("/api/users/{user_id}/unlock", userPath(id));
    },
    onSuccess: invalidate,
  });
}

/** On yourself this ends the current session too. */
export function useLogOutUserEverywhere(id: number) {
  const invalidate = useInvalidateUsers();
  return useMutation({
    mutationFn: async () => {
      await api.POST("/api/users/{user_id}/logout-all", userPath(id));
    },
    onSuccess: invalidate,
  });
}
