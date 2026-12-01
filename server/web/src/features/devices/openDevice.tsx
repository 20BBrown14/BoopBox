import { Navigate, useLocation, useParams } from "react-router";

/**
 * The device open in the devices page's panel lives in router state, not the
 * URL, so opening, switching and closing add no history entries.
 */
interface OpenDeviceState {
  openDevice: string;
}

export function openDeviceState(id: string): OpenDeviceState {
  return { openDevice: id };
}

export function openDeviceFrom(state: unknown): string | null {
  if (typeof state !== "object" || state === null || !("openDevice" in state)) {
    return null;
  }
  return typeof state.openDevice === "string" ? state.openDevice : null;
}

/** `/devices/:id` is a shareable link: it becomes `/devices` with that device open. */
export function DeviceLinkRedirect() {
  const { id } = useParams();
  const { search } = useLocation();
  return (
    <Navigate
      to={{ pathname: "/devices", search }}
      replace={true}
      state={id ? openDeviceState(id) : null}
    />
  );
}
