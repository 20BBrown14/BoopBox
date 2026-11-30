import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, bodyOf } from "../../api/client";
import { queryKeys } from "../../api/queryKeys";
import type { components } from "../../api/schema";

export type PermissionCatalog = components["schemas"]["PermissionCatalogOut"];
export type CatalogPermission = components["schemas"]["PermissionOut"];
export type GrantableDevice = components["schemas"]["GrantableDeviceOut"];
export type UserGrants = components["schemas"]["UserGrantsOut"];
export type Grants = components["schemas"]["GrantsIn"];

const userPath = (id: number) => ({ params: { path: { user_id: id } } });

export function usePermissionCatalog(enabled = true) {
  return useQuery({
    queryKey: queryKeys.permissions,
    queryFn: async () => bodyOf(await api.GET("/api/permissions")),
    enabled,
  });
}

export function useUserPermissions(id: number, enabled = true) {
  return useQuery({
    queryKey: queryKeys.users.permissions(id),
    queryFn: async () =>
      bodyOf(await api.GET("/api/users/{user_id}/permissions", userPath(id))),
    enabled,
  });
}

export function useReplaceUserPermissions(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: Grants) =>
      bodyOf(
        await api.PUT("/api/users/{user_id}/permissions", {
          ...userPath(id),
          body,
        }),
      ),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.users.permissions(id),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.me }),
      ]),
  });
}
