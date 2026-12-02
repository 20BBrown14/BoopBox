import { Navigate, useLocation, useParams } from "react-router";

/**
 * The user open in the users page's panel lives in router state, not the URL,
 * so opening, switching and closing add no history entries.
 */
interface OpenUserState {
  openUser: number;
}

export function openUserState(id: number): OpenUserState {
  return { openUser: id };
}

export function openUserFrom(state: unknown): number | null {
  if (typeof state !== "object" || state === null || !("openUser" in state)) {
    return null;
  }
  return typeof state.openUser === "number" ? state.openUser : null;
}

/** A whole number from 1 up, else null. */
function userIdFrom(raw: string | undefined): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id >= 1 ? id : null;
}

/** `/users/:id` is a shareable link: it becomes `/users` with that user open. */
export function UserLinkRedirect() {
  const { id } = useParams();
  const { search } = useLocation();
  const userId = userIdFrom(id);
  return (
    <Navigate
      to={{ pathname: "/users", search }}
      replace={true}
      state={userId === null ? null : openUserState(userId)}
    />
  );
}
