import {
  hashKey,
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api, bodyOf } from "../../api/client";
import { type MappingListQuery, queryKeys } from "../../api/queryKeys";
import type { components } from "../../api/schema";

export type Mapping = components["schemas"]["MappingOut"];
export type MappingDetail = components["schemas"]["MappingDetail"];
export type MappingCreate = components["schemas"]["MappingCreate"];
export type MappingSave = components["schemas"]["MappingSave"];
export type MappingSort = components["schemas"]["MappingSort"];
export type MappingEntry = components["schemas"]["EntryOut"];
export type PlayOrder = MappingDetail["play_order"];
export type PlayType = MappingDetail["play_type"];

const mappingPath = (id: number) => ({ params: { path: { mapping_id: id } } });

/** A tag's mapping can change with any mapping write, so tags refresh too. */
function useInvalidateMappings() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.mappings.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.tags.all }),
    ]);
}

export function useMappings(query: MappingListQuery) {
  return useQuery({
    queryKey: queryKeys.mappings.list(query),
    queryFn: async () =>
      bodyOf(await api.GET("/api/mappings", { params: { query } })),
    // Keeps the current page on screen while the next one loads.
    placeholderData: keepPreviousData,
  });
}

export function useMapping(id: number) {
  return useQuery({
    queryKey: queryKeys.mappings.detail(id),
    queryFn: async () =>
      bodyOf(await api.GET("/api/mappings/{mapping_id}", mappingPath(id))),
  });
}

/** A tag's mapping can change, so tags are refreshed too. */
export function useCreateMapping() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateMappings();
  return useMutation({
    mutationFn: async (body: MappingCreate) =>
      bodyOf(await api.POST("/api/mappings", { body })),
    onSuccess: (mapping) => {
      queryClient.setQueryData(queryKeys.mappings.detail(mapping.id), mapping);
      return invalidate();
    },
  });
}

const needsCheck = (mapping: MappingDetail) =>
  mapping.entries.some(
    (entry) => entry.source_usable && entry.status === "unknown",
  );

/**
 * A save that leaves entries unchecked checks them before it finishes, so
 * entries just added don't come back as "Not checked". The save has happened
 * by then, so a failed check only leaves them unchecked.
 *
 * Returned from onSuccess, so the mutation stays pending until the refetch.
 */
export function useSaveMapping(id: number) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateMappings();
  return useMutation({
    mutationFn: async (body: MappingSave) => {
      const saved = bodyOf(
        await api.PUT("/api/mappings/{mapping_id}", {
          ...mappingPath(id),
          body,
        }),
      );
      if (!needsCheck(saved)) return saved;
      try {
        return bodyOf(
          await api.POST("/api/mappings/{mapping_id}/check", mappingPath(id)),
        );
      } catch {
        return saved;
      }
    },
    onSuccess: (mapping) => {
      queryClient.setQueryData(queryKeys.mappings.detail(id), mapping);
      return invalidate();
    },
  });
}

/** Checks change entry statuses and counts only, so tags stay as they are. */
export function useCheckMapping(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      bodyOf(
        await api.POST("/api/mappings/{mapping_id}/check", mappingPath(id)),
      ),
    onSuccess: (mapping) => {
      queryClient.setQueryData(queryKeys.mappings.detail(id), mapping);
      return queryClient.invalidateQueries({
        queryKey: queryKeys.mappings.all,
      });
    },
  });
}

/** 202 means only that the command went out; the box doesn't answer. */
export function useWriteTag(id: number) {
  return useMutation({
    mutationFn: async (deviceId: string) => {
      await api.POST("/api/mappings/{mapping_id}/write-tag", {
        ...mappingPath(id),
        body: { device_id: deviceId },
      });
    },
  });
}

export function useDeleteMapping(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await api.DELETE("/api/mappings/{mapping_id}", mappingPath(id));
    },
    onSuccess: () => {
      // As for sources: don't refetch the deleted mapping under the closing panel.
      const detail = queryKeys.mappings.detail(id);
      queryClient.removeQueries({
        queryKey: detail,
        exact: true,
        type: "inactive",
      });
      return Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.mappings.all,
          predicate: (query) => query.queryHash !== hashKey(detail),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tags.all }),
      ]);
    },
  });
}
