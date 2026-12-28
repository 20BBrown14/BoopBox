import { Navigate, useLocation, useParams } from "react-router";

/** As for sources: the open mix lives in router state, not the URL. */
interface OpenMixState {
  openMix: number;
}

export function openMixState(id: number): OpenMixState {
  return { openMix: id };
}

export function openMixFrom(state: unknown): number | null {
  if (typeof state !== "object" || state === null || !("openMix" in state)) {
    return null;
  }
  return typeof state.openMix === "number" ? state.openMix : null;
}

/** A whole number from 1 up, else null. */
function mixIdFrom(raw: string | undefined): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id >= 1 ? id : null;
}

/** `/mixes/:id` is a shareable link: it becomes `/mixes` with that mix open. */
export function MixLinkRedirect() {
  const { id } = useParams();
  const { search } = useLocation();
  const mixId = mixIdFrom(id);
  return (
    <Navigate
      to={{ pathname: "/mixes", search }}
      replace={true}
      state={mixId === null ? null : openMixState(mixId)}
    />
  );
}
