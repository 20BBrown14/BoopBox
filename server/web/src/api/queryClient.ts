import { notifications } from "@mantine/notifications";
import {
  MutationCache,
  QueryCache,
  QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import i18n from "../i18n";
import { ApiError, NETWORK_CODE } from "./ApiError";
import { getNavigation, loginPath, PUBLIC_PATHS } from "./navigation";
import { queryKeys } from "./queryKeys";

const MAX_RETRIES = 2;

/** Answers about something the server depends on; the screen shows them. */
const SCREEN_CODES = new Set(["source_unavailable", "mqtt_unavailable"]);
const isScreenAnswer = (error: Error) =>
  error instanceof ApiError && SCREEN_CODES.has(error.code);

function retry(failureCount: number, error: Error): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
    return false;
  }
  if (isScreenAnswer(error)) return false;
  return failureCount < MAX_RETRIES;
}

function signOut(client: QueryClient) {
  const navigation = getNavigation();
  const here = navigation?.location ?? globalThis.location;
  // A failed login is a 401 too, and the form deals with it. A logged-out
  // visitor on the invite page is expected.
  if (PUBLIC_PATHS.has(here.pathname)) return;

  client.clear();
  const to = loginPath(here);
  if (navigation) navigation.navigate(to, { replace: true });
  else globalThis.location.replace(to);
}

type GlobalReaction = "sign out" | "forbidden" | "retry";

/**
 * What the query client does with an error by itself. Screens leave these
 * alone and deal with the rest.
 */
export function globalReaction(
  error: unknown,
  queryKey?: QueryKey,
): GlobalReaction | null {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 401) return "sign out";
  if (error.status === 403) {
    // A 403 that names a field is a rejected input (a wrong current password),
    // and a rejected `me` would only refetch itself.
    if (error.field !== undefined || queryKey?.[0] === queryKeys.me[0]) {
      return null;
    }
    return "forbidden";
  }
  if (isScreenAnswer(error)) return null;
  if (error.status >= 500 || error.code === NETWORK_CODE) return "retry";
  return null;
}

function handleError(client: QueryClient, error: unknown, queryKey?: QueryKey) {
  const t = i18n.getFixedT(null, "errors");
  switch (globalReaction(error, queryKey)) {
    case "sign out":
      signOut(client);
      break;
    case "forbidden":
      notifications.show({
        id: "forbidden",
        color: "red",
        title: t("notify.forbidden.title"),
        message: t("notify.forbidden.message"),
      });
      void client.invalidateQueries({ queryKey: queryKeys.me });
      break;
    case "retry":
      notifications.show({
        id: "retry",
        color: "red",
        title: t("notify.retry.title"),
        message: t("notify.retry.message"),
      });
      break;
    case null:
      break;
  }
}

export function createQueryClient(): QueryClient {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => handleError(client, error, query.queryKey),
    }),
    mutationCache: new MutationCache({
      onError: (error) => handleError(client, error),
    }),
    defaultOptions: { queries: { retry } },
  });
  return client;
}
