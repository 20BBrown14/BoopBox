import { Navigate, useLocation, useParams } from "react-router";

/** As for sources: the open mapping lives in router state, not the URL. */
interface OpenMappingState {
  openMapping: number;
}

export function openMappingState(id: number): OpenMappingState {
  return { openMapping: id };
}

export function openMappingFrom(state: unknown): number | null {
  if (
    typeof state !== "object" ||
    state === null ||
    !("openMapping" in state)
  ) {
    return null;
  }
  return typeof state.openMapping === "number" ? state.openMapping : null;
}

/** A whole number from 1 up, else null. */
function mappingIdFrom(raw: string | undefined): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id >= 1 ? id : null;
}

/** `/mappings/:id` is a shareable link: it becomes `/mappings` with that mapping open. */
export function MappingLinkRedirect() {
  const { id } = useParams();
  const { search } = useLocation();
  const mappingId = mappingIdFrom(id);
  return (
    <Navigate
      to={{ pathname: "/mappings", search }}
      replace={true}
      state={mappingId === null ? null : openMappingState(mappingId)}
    />
  );
}
