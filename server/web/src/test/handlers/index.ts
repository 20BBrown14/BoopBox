import type { HttpHandler } from "msw";
import { devicesHandlers } from "./devices";
import { meHandler } from "./me";
import { serverSettingsHandlers } from "./serverSettings";

// /devices is the landing page, so most app-level tests open it.
export const handlers: HttpHandler[] = [
  meHandler(),
  ...devicesHandlers(),
  ...serverSettingsHandlers(),
];
