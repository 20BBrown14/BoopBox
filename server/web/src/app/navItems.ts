import {
  type Icon,
  IconDeviceSpeaker,
  IconNfc,
  IconServer,
  IconSettings,
  IconUserCircle,
  IconUsers,
  IconVinyl,
} from "@tabler/icons-react";
import type { Permission } from "../features/auth/can";

export interface NavItem {
  path: string;
  label:
    | "nav.devices"
    | "nav.mixes"
    | "nav.tags"
    | "nav.sources"
    | "nav.users"
    | "nav.serverSettings"
    | "nav.account";
  icon: Icon;
  /** Hidden from users who lack it. */
  permission?: Permission;
  /** Shown to the server owner only. */
  ownerOnly?: true;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { path: "/devices", label: "nav.devices", icon: IconDeviceSpeaker },
  {
    path: "/mixes",
    label: "nav.mixes",
    icon: IconVinyl,
  },
  {
    path: "/tags",
    label: "nav.tags",
    icon: IconNfc,
    ownerOnly: true,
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
