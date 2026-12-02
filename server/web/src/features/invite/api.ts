import { useQuery } from "@tanstack/react-query";
import { api, bodyOf } from "../../api/client";
import { queryKeys } from "../../api/queryKeys";
import type { components } from "../../api/schema";
import { useSecretMutation } from "../../api/secretMutation";

export type InviteRedeem = components["schemas"]["InviteRedeemRequest"];

/**
 * The code stays out of the key, so the cache only ever holds the display
 * name, and that is dropped once the page closes.
 */
export function useInviteCheck(code: string | null) {
  return useQuery({
    queryKey: queryKeys.inviteCheck,
    queryFn: async () =>
      bodyOf(
        await api.POST("/api/invites/check", { body: { code: code ?? "" } }),
      ),
    enabled: code !== null,
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
}

/** Its variables hold the code and password, hence the secret rule. */
export function useRedeemInvite() {
  return useSecretMutation({
    mutationFn: async (body: InviteRedeem) =>
      bodyOf(await api.POST("/api/invites/redeem", { body })),
  });
}
