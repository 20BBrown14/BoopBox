import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../api/ApiError";
import { api, bodyOf } from "../../api/client";
import { queryKeys } from "../../api/queryKeys";
import type { components } from "../../api/schema";

export type ServerSetting = components["schemas"]["SettingInfoOut"];

export type SettingChange =
  { key: string; reset: true } | { key: string; reset: false; value: unknown };

export interface SaveResult {
  saved: string[];
  /** Rejected values. Saving carries on past them. */
  rejected: { key: string; error: ApiError }[];
}

const settingPath = (key: string) => ({ params: { path: { key } } });

async function apply(change: SettingChange) {
  if (change.reset) {
    bodyOf(
      await api.DELETE("/api/server-settings/{key}", settingPath(change.key)),
    );
  } else {
    bodyOf(
      await api.PUT("/api/server-settings/{key}", {
        ...settingPath(change.key),
        body: { value: change.value },
      }),
    );
  }
}

export function useServerSettings() {
  return useQuery({
    queryKey: queryKeys.serverSettings,
    queryFn: async () => bodyOf(await api.GET("/api/server-settings")),
  });
}

/**
 * One request per change, in order, since the server takes one setting at a
 * time. Any failure other than a rejected value stops the rest and throws.
 */
export function useSaveServerSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (changes: SettingChange[]): Promise<SaveResult> => {
      const result: SaveResult = { saved: [], rejected: [] };
      for (const change of changes) {
        try {
          await apply(change);
          result.saved.push(change.key);
        } catch (error) {
          if (
            !(error instanceof ApiError) ||
            error.code !== "invalid_request"
          ) {
            throw error;
          }
          result.rejected.push({ key: change.key, error });
        }
      }
      return result;
    },
    // Returned, so the mutation stays pending until the refetch.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.serverSettings }),
  });
}
