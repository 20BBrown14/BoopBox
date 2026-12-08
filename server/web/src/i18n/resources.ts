import account from "../locales/en/account.json";
import auth from "../locales/en/auth.json";
import common from "../locales/en/common.json";
import devices from "../locales/en/devices.json";
import errors from "../locales/en/errors.json";
import invite from "../locales/en/invite.json";
import mappings from "../locales/en/mappings.json";
import permissions from "../locales/en/permissions.json";
import serverSettings from "../locales/en/serverSettings.json";
import sources from "../locales/en/sources.json";
import tags from "../locales/en/tags.json";
import users from "../locales/en/users.json";

/** English is bundled and is the source of truth for keys. */
export const resources = {
  common,
  auth,
  account,
  devices,
  errors,
  invite,
  mappings,
  permissions,
  serverSettings,
  sources,
  tags,
  users,
} as const;

export type Namespace = keyof typeof resources;

export const defaultNS: Namespace = "common";
