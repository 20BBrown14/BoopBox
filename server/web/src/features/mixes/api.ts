import {
  hashKey,
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api, bodyOf } from "../../api/client";
import { type MixListQuery, queryKeys } from "../../api/queryKeys";
import type { components } from "../../api/schema";

export type Mix = components["schemas"]["MixOut"];
export type MixDetail = components["schemas"]["MixDetail"];
export type MixCreate = components["schemas"]["MixCreate"];
export type MixSave = components["schemas"]["MixSave"];
export type MixSort = components["schemas"]["MixSort"];
export type MixEntry = components["schemas"]["EntryOut"];
export type PlayOrder = MixDetail["play_order"];
export type PlayType = MixDetail["play_type"];

const mixPath = (id: number) => ({ params: { path: { mix_id: id } } });

/** A tag's mix can change with any mix write, so tags refresh too. */
function useInvalidateMixes() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.mixes.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.tags.all }),
    ]);
}

export function useMixes(query: MixListQuery) {
  return useQuery({
    queryKey: queryKeys.mixes.list(query),
    queryFn: async () =>
      bodyOf(await api.GET("/api/mixes", { params: { query } })),
    // Keeps the current page on screen while the next one loads.
    placeholderData: keepPreviousData,
  });
}

export function useMix(id: number) {
  return useQuery({
    queryKey: queryKeys.mixes.detail(id),
    queryFn: async () =>
      bodyOf(await api.GET("/api/mixes/{mix_id}", mixPath(id))),
  });
}

/** A tag's mix can change, so tags are refreshed too. */
export function useCreateMix() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateMixes();
  return useMutation({
    mutationFn: async (body: MixCreate) =>
      bodyOf(await api.POST("/api/mixes", { body })),
    onSuccess: (mix) => {
      queryClient.setQueryData(queryKeys.mixes.detail(mix.id), mix);
      return invalidate();
    },
  });
}

const needsCheck = (mix: MixDetail) =>
  mix.entries.some(
    (entry) => entry.source_usable && entry.status === "unknown",
  );

/**
 * A save that leaves entries unchecked checks them before it finishes, so
 * entries just added don't come back as "Not checked". The save has happened
 * by then, so a failed check only leaves them unchecked.
 *
 * Returned from onSuccess, so the mutation stays pending until the refetch.
 */
export function useSaveMix(id: number) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateMixes();
  return useMutation({
    mutationFn: async (body: MixSave) => {
      const saved = bodyOf(
        await api.PUT("/api/mixes/{mix_id}", {
          ...mixPath(id),
          body,
        }),
      );
      if (!needsCheck(saved)) return saved;
      try {
        return bodyOf(await api.POST("/api/mixes/{mix_id}/check", mixPath(id)));
      } catch {
        return saved;
      }
    },
    onSuccess: (mix) => {
      queryClient.setQueryData(queryKeys.mixes.detail(id), mix);
      return invalidate();
    },
  });
}

/** Checks change entry statuses and counts only, so tags stay as they are. */
export function useCheckMix(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      bodyOf(await api.POST("/api/mixes/{mix_id}/check", mixPath(id))),
    onSuccess: (mix) => {
      queryClient.setQueryData(queryKeys.mixes.detail(id), mix);
      return queryClient.invalidateQueries({
        queryKey: queryKeys.mixes.all,
      });
    },
  });
}

/** Copy for someone else's mix, Duplicate for your own: the same request. */
export function useCopyMix(id: number) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateMixes();
  return useMutation({
    mutationFn: async () =>
      bodyOf(await api.POST("/api/mixes/{mix_id}/copy", mixPath(id))),
    onSuccess: (mix) => {
      queryClient.setQueryData(queryKeys.mixes.detail(mix.id), mix);
      return invalidate();
    },
  });
}

export function useSetMixOwner(id: number) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateMixes();
  return useMutation({
    mutationFn: async (userId: number) =>
      bodyOf(
        await api.PUT("/api/mixes/{mix_id}/owner", {
          ...mixPath(id),
          body: { user_id: userId },
        }),
      ),
    onSuccess: (mix) => {
      queryClient.setQueryData(queryKeys.mixes.detail(id), mix);
      return invalidate();
    },
  });
}

/** 202 means only that the command went out; the box doesn't answer. */
export function useWriteTag(id: number) {
  return useMutation({
    mutationFn: async (deviceId: string) => {
      await api.POST("/api/mixes/{mix_id}/write-tag", {
        ...mixPath(id),
        body: { device_id: deviceId },
      });
    },
  });
}

export function useDeleteMix(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await api.DELETE("/api/mixes/{mix_id}", mixPath(id));
    },
    onSuccess: () => {
      // As for sources: don't refetch the deleted mix under the closing panel.
      const detail = queryKeys.mixes.detail(id);
      queryClient.removeQueries({
        queryKey: detail,
        exact: true,
        type: "inactive",
      });
      return Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.mixes.all,
          predicate: (query) => query.queryHash !== hashKey(detail),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tags.all }),
      ]);
    },
  });
}
