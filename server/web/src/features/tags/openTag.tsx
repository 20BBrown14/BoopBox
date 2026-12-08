import { Navigate, useLocation, useParams } from "react-router";

/** As for mappings: the open tag lives in router state, not the URL. */
interface OpenTagState {
  openTag: number;
}

export function openTagState(id: number): OpenTagState {
  return { openTag: id };
}

export function openTagFrom(state: unknown): number | null {
  if (typeof state !== "object" || state === null || !("openTag" in state)) {
    return null;
  }
  return typeof state.openTag === "number" ? state.openTag : null;
}

/** A whole number from 1 up, else null. */
function tagIdFrom(raw: string | undefined): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id >= 1 ? id : null;
}

/** `/tags/:id` is a shareable link: it becomes `/tags` with that tag open. */
export function TagLinkRedirect() {
  const { id } = useParams();
  const { search } = useLocation();
  const tagId = tagIdFrom(id);
  return (
    <Navigate
      to={{ pathname: "/tags", search }}
      replace={true}
      state={tagId === null ? null : openTagState(tagId)}
    />
  );
}
