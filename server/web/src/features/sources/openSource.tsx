import { Navigate, useLocation, useParams } from "react-router";

/** As for devices: the open source lives in router state, not the URL. */
interface OpenSourceState {
  openSource: number;
}

export function openSourceState(id: number): OpenSourceState {
  return { openSource: id };
}

export function openSourceFrom(state: unknown): number | null {
  if (typeof state !== "object" || state === null || !("openSource" in state)) {
    return null;
  }
  return typeof state.openSource === "number" ? state.openSource : null;
}

/** A whole number from 1 up, else null. */
function sourceIdFrom(raw: string | undefined): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id >= 1 ? id : null;
}

/** `/sources/:id` is a shareable link: it becomes `/sources` with that source open. */
export function SourceLinkRedirect() {
  const { id } = useParams();
  const { search } = useLocation();
  const sourceId = sourceIdFrom(id);
  return (
    <Navigate
      to={{ pathname: "/sources", search }}
      replace={true}
      state={sourceId === null ? null : openSourceState(sourceId)}
    />
  );
}
