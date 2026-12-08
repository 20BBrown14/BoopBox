import {
  hashKey,
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api, bodyOf } from "../../api/client";
import { type DeviceListQuery, queryKeys } from "../../api/queryKeys";
import type { components } from "../../api/schema";
import { useSecretMutation } from "../../api/secretMutation";

export type Device = components["schemas"]["DeviceOut"];
export type DevicePage = components["schemas"]["DevicePage"];
export type DeviceCreate = components["schemas"]["DeviceCreate"];
export type DeviceCreated = components["schemas"]["DeviceCreated"];
export type DeviceUpdate = components["schemas"]["DeviceUpdate"];
export type DeviceSort = components["schemas"]["DeviceSort"];

const devicePath = (id: string) => ({ params: { path: { device_id: id } } });

/** Returned from onSuccess, so the mutation stays pending until the refetch. */
function useInvalidateDevices() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
}

export function useDevices(query: DeviceListQuery) {
  return useQuery({
    queryKey: queryKeys.devices.list(query),
    queryFn: async () =>
      bodyOf(await api.GET("/api/devices", { params: { query } })),
    // Keeps the current page on screen while the next one loads.
    placeholderData: keepPreviousData,
  });
}

export function useDevice(id: string) {
  return useQuery({
    queryKey: queryKeys.devices.detail(id),
    queryFn: async () =>
      bodyOf(await api.GET("/api/devices/{device_id}", devicePath(id))),
  });
}

/** The most the API returns in one page. */
export const ALL_DEVICES_LIMIT = 200;

/** For pickers and names: the boxes this user can see, by name. */
export function useAllDevices() {
  return useDevices({
    limit: ALL_DEVICES_LIMIT,
    offset: 0,
    sort: "name",
    order: "asc",
  });
}

/** The result holds both secrets: call `reset()` once they have been shown. */
export function useCreateDevice() {
  const invalidate = useInvalidateDevices();
  return useSecretMutation({
    mutationFn: async (body: DeviceCreate) =>
      bodyOf(await api.POST("/api/devices", { body })),
    onSuccess: invalidate,
  });
}

/** The result holds the new secret: call `reset()` once it has been shown. */
export function useRegenerateOtaSecret(id: string) {
  const invalidate = useInvalidateDevices();
  return useSecretMutation({
    mutationFn: async () =>
      bodyOf(
        await api.POST("/api/devices/{device_id}/ota-secret", devicePath(id)),
      ),
    onSuccess: invalidate,
  });
}

/** The result holds the new token: call `reset()` once it has been shown. */
export function useRegenerateDeviceToken(id: string) {
  const invalidate = useInvalidateDevices();
  return useSecretMutation({
    mutationFn: async () =>
      bodyOf(
        await api.POST("/api/devices/{device_id}/device-token", devicePath(id)),
      ),
    onSuccess: invalidate,
  });
}

export function useUpdateDevice(id: string) {
  const invalidate = useInvalidateDevices();
  return useMutation({
    mutationFn: async (body: DeviceUpdate) =>
      bodyOf(
        await api.PATCH("/api/devices/{device_id}", {
          ...devicePath(id),
          body,
        }),
      ),
    onSuccess: invalidate,
  });
}

export function useDeleteDevice(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await api.DELETE("/api/devices/{device_id}", devicePath(id));
    },
    onSuccess: () => {
      // Refetching the deleted device would only 404 under the panel that is
      // closing. Unobserved, it's dropped now; observed, it's left to be
      // garbage-collected once the panel unmounts.
      const detail = queryKeys.devices.detail(id);
      queryClient.removeQueries({
        queryKey: detail,
        exact: true,
        type: "inactive",
      });
      return queryClient.invalidateQueries({
        queryKey: queryKeys.devices.all,
        predicate: (query) => query.queryHash !== hashKey(detail),
      });
    },
  });
}
