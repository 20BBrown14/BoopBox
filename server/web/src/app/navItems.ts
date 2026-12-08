import {
  type Icon,
  IconDeviceSpeaker,
  IconLink,
  IconNfc,
  IconServer,
  IconSettings,
  IconUserCircle,
  IconUsers,
} from "@tabler/icons-react";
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
  icon: Icon;
  /** Hidden from users who lack it. */
  permission?: Permission;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { path: "/devices", label: "nav.devices", icon: IconDeviceSpeaker },
  {
    path: "/mappings",
    label: "nav.mappings",
    icon: IconLink,
    permission: "mappings.edit",
  },
  {
    path: "/tags",
    label: "nav.tags",
    icon: IconNfc,
    permission: "mappings.edit",
  },
  {
    path: "/sources",
    label: "nav.sources",
    icon: IconServer,
    permission: "sources.manage",
  },
  {
    path: "/users",
    label: "nav.users",
    icon: IconUsers,
    permission: "users.manage",
  },
  {
    path: "/server-settings",
    label: "nav.serverSettings",
    icon: IconSettings,
    permission: "server_settings.manage",
  },
  { path: "/account", label: "nav.account", icon: IconUserCircle },
];
