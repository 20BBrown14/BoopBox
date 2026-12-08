import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, bodyOf } from "../../api/client";
import { queryKeys, type TagListQuery } from "../../api/queryKeys";
import type { components } from "../../api/schema";

export type Tag = components["schemas"]["TagOut"];
export type TagSort = components["schemas"]["TagSort"];

export function useTags(query: TagListQuery) {
  return useQuery({
    queryKey: queryKeys.tags.list(query),
    queryFn: async () =>
      bodyOf(await api.GET("/api/tags", { params: { query } })),
    // Keeps the current page on screen while the next one loads.
    placeholderData: keepPreviousData,
  });
}

export function useTag(id: number) {
  return useQuery({
    queryKey: queryKeys.tags.detail(id),
    queryFn: async () =>
      bodyOf(
        await api.GET("/api/tags/{tag_id}", {
          params: { path: { tag_id: id } },
        }),
      ),
  });
}
