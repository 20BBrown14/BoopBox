import {
  hashKey,
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api, bodyOf } from "../../api/client";
import {
  queryKeys,
  type SourceItemsQuery,
  type SourceListQuery,
} from "../../api/queryKeys";
import type { components } from "../../api/schema";
import { useSecretMutation } from "../../api/secretMutation";

export type Source = components["schemas"]["SourceOut"];
export type SourcePage = components["schemas"]["SourcePage"];
export type SourceCreate = components["schemas"]["SourceCreate"];
export type SourceUpdate = components["schemas"]["SourceUpdate"];
export type SourceSort = components["schemas"]["SourceSort"];
export type SourceType = components["schemas"]["SourceTypeOut"];
export type SettingField = components["schemas"]["SettingFieldOut"];
export type CheckResult = components["schemas"]["CheckOut"];
export type Seed = components["schemas"]["SeedOut"];
export type BrowseNode = components["schemas"]["BrowseNodeOut"];
export type NodeType = BrowseNode["type"];

/** How often an open source is refetched while its seed runs. */
export const SEED_POLL_MS = 2000;

const sourcePath = (id: number) => ({ params: { path: { source_id: id } } });

/**
 * Entries show their source's state, so a source write refreshes mappings too.
 * Returned from onSuccess, so the mutation stays pending until the refetch.
 */
function useInvalidateSources() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.sources.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.mappings.all }),
    ]);
}

export function useSourceTypes() {
  return useQuery({
    queryKey: queryKeys.sourceTypes,
    queryFn: async () => bodyOf(await api.GET("/api/source-types")),
    staleTime: Infinity,
  });
}

export function useSources(query: SourceListQuery) {
  return useQuery({
    queryKey: queryKeys.sources.list(query),
    queryFn: async () =>
      bodyOf(await api.GET("/api/sources", { params: { query } })),
    // Keeps the current page on screen while the next one loads.
    placeholderData: keepPreviousData,
  });
}

export const ALL_SOURCES_LIMIT = 200;

/** For pickers: every live source, by name. */
export function useAllSources() {
  return useSources({
    limit: ALL_SOURCES_LIMIT,
    offset: 0,
    sort: "name",
    order: "asc",
  });
}

export const BROWSE_PAGE_SIZE = 50;
const BROWSE_STALE_MS = 5 * 60 * 1000;

/**
 * One folder or one search, a page at a time. A page can come back short and
 * still have more after it; only `next_offset` says when it ends.
 */
export function useSourceItems(sourceId: number, query: SourceItemsQuery) {
  return useInfiniteQuery({
    queryKey: queryKeys.sources.items(sourceId, query),
    queryFn: async ({ pageParam }) =>
      bodyOf(
        await api.GET("/api/sources/{source_id}/items", {
          params: {
            path: { source_id: sourceId },
            query: { ...query, limit: BROWSE_PAGE_SIZE, offset: pageParam },
          },
        }),
      ),
    initialPageParam: 0,
    getNextPageParam: (page) => page.next_offset ?? undefined,
    staleTime: BROWSE_STALE_MS,
  });
}

export function useSource(id: number) {
  return useQuery({
    queryKey: queryKeys.sources.detail(id),
    queryFn: async () =>
      bodyOf(await api.GET("/api/sources/{source_id}", sourcePath(id))),
    refetchInterval: (query) =>
      query.state.data?.seed?.state === "running" ? SEED_POLL_MS : false,
  });
}

/**
 * The variables hold the credential: call `reset()` once it has succeeded so
 * the mutation cache drops them.
 */
export function useCreateSource() {
  const invalidate = useInvalidateSources();
  return useSecretMutation({
    mutationFn: async (body: SourceCreate) =>
      bodyOf(await api.POST("/api/sources", { body })),
    onSuccess: invalidate,
  });
}

/** May carry a credential, so treat it like `useCreateSource`. */
export function useUpdateSource(id: number) {
  const invalidate = useInvalidateSources();
  return useSecretMutation({
    mutationFn: async (body: SourceUpdate) =>
      bodyOf(
        await api.PATCH("/api/sources/{source_id}", {
          ...sourcePath(id),
          body,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** The variables hold the credential: call `reset()` once it has succeeded. */
export function useReplaceSourceSecret(id: number) {
  const invalidate = useInvalidateSources();
  return useSecretMutation({
    mutationFn: async (secret: string) => {
      await api.PUT("/api/sources/{source_id}/secret", {
        ...sourcePath(id),
        body: { secret },
      });
    },
    onSuccess: invalidate,
  });
}

export function useCheckSource(id: number) {
  return useMutation({
    mutationFn: async () =>
      bodyOf(await api.POST("/api/sources/{source_id}/check", sourcePath(id))),
  });
}

export function useReseedSource(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      bodyOf(await api.POST("/api/sources/{source_id}/seed", sourcePath(id))),
    onSuccess: (source) => {
      queryClient.setQueryData(queryKeys.sources.detail(id), source);
      return queryClient.invalidateQueries({
        queryKey: queryKeys.sources.all,
      });
    },
  });
}

export function useDeleteSource(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await api.DELETE("/api/sources/{source_id}", sourcePath(id));
    },
    onSuccess: () => {
      // As for devices: don't refetch the deleted source under the closing panel.
      const detail = queryKeys.sources.detail(id);
      queryClient.removeQueries({
        queryKey: detail,
        exact: true,
        type: "inactive",
      });
      return Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.sources.all,
          predicate: (query) => query.queryHash !== hashKey(detail),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.mappings.all }),
      ]);
    },
  });
}
