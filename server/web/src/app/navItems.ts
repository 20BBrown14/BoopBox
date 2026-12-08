import type { Permission } from "../features/auth/can";

export interface NavItem {
  path: string;
  label:
    | "nav.devices"
    | "nav.mappings"
    | "nav.tags"
    | "nav.sources"
    | "nav.users"
    | "nav.serverSettings"
    | "nav.account";
  /** Hidden from users who lack it. */
  permission?: Permission;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { path: "/devices", label: "nav.devices" },
  { path: "/mappings", label: "nav.mappings", permission: "mappings.edit" },
  { path: "/tags", label: "nav.tags", permission: "mappings.edit" },
  { path: "/sources", label: "nav.sources", permission: "sources.manage" },
  { path: "/users", label: "nav.users", permission: "users.manage" },
  {
    path: "/server-settings",
    label: "nav.serverSettings",
    permission: "server_settings.manage",
  },
  { path: "/account", label: "nav.account" },
];
