import type { ReactNode } from "react";
import { NoPermission } from "../../components/NoPermission";
import { useMe } from "./api";

/** For screens only the server owner has, with no permission to grant. */
export function RequireOwner({ children }: { children: ReactNode }) {
  const { data: me } = useMe();
  return me?.is_owner ? children : <NoPermission />;
}
