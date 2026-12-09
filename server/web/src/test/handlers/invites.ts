import { http, HttpResponse } from "msw";
import type { components } from "../../api/schema";

type CheckIn = components["schemas"]["InviteCheckRequest"];
type CheckOut = components["schemas"]["InviteCheckOut"];
type RedeemIn = components["schemas"]["InviteRedeemRequest"];
type SessionOut = components["schemas"]["SessionOut"];

interface ErrorBody {
  code: string;
  message: string;
  field?: string;
}

export interface InvitesStore {
  /** Open codes and the display name each one is for. */
  codes: Map<string, string>;
  /** Local usernames already held by someone. */
  takenUsernames: Set<string>;
  /** Called with the redeemed username, so a test can log that user in. */
  onRedeem?: (username: string) => void;
}

export function createInvitesStore(
  codes: Record<string, string> = {},
  takenUsernames: string[] = [],
): InvitesStore {
  return {
    codes: new Map(Object.entries(codes)),
    takenUsernames: new Set(takenUsernames),
  };
}

const invalidCode = () =>
  HttpResponse.json<ErrorBody>(
    { code: "not_found", message: "invalid or expired invite", field: "code" },
    { status: 404 },
  );

/** Install with `server.use(...invitesHandlers(store))`. */
export function invitesHandlers(store: InvitesStore) {
  return [
    http.post<never, CheckIn, CheckOut | ErrorBody>(
      "*/api/invites/check",
      async ({ request }) => {
        const { code } = await request.json();
        const name = store.codes.get(code);
        return name === undefined
          ? invalidCode()
          : HttpResponse.json({ display_name: name });
      },
    ),

    http.post<never, RedeemIn, SessionOut | ErrorBody>(
      "*/api/invites/redeem",
      async ({ request }) => {
        const { code, username } = await request.json();
        if (!store.codes.has(code)) return invalidCode();
        if (store.takenUsernames.has(username)) {
          return HttpResponse.json<ErrorBody>(
            {
              code: "conflict",
              message: "username is taken",
              field: "username",
            },
            { status: 409 },
          );
        }
        store.codes.delete(code);
        store.takenUsernames.add(username);
        store.onRedeem?.(username);
        return HttpResponse.json({ must_change_password: false });
      },
    ),
  ];
}
