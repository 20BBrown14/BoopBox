import type { ServerSetting } from "./api";

export const GROUPS = [
  "general",
  "mqtt",
  "auth",
  "invites",
  "retention",
  "backup",
  "ota",
  "playback",
  "secrets",
] as const;

export type KnownGroup = (typeof GROUPS)[number];

/** Not read by the server yet, so not offered. */
export const HIDDEN_KEYS: readonly string[] = ["streaming.mode"];

/** Keys where `0` means keep everything and a smaller number deletes data. */
export function keepsData(key: string): boolean {
  return key.endsWith("retention_days") || key === "backup.keep_count";
}

/** True when going from `from` to `to` keeps less. `0` keeps everything. */
export function shortens(from: unknown, to: unknown): boolean {
  if (typeof from !== "number" || typeof to !== "number") return false;
  if (to === 0) return false;
  return from === 0 || to < from;
}

export function groupOf(key: string): string {
  if (key.endsWith("retention_days") || key.startsWith("retention.")) {
    return "retention";
  }
  if (!key.includes(".") || key.startsWith("streaming.")) return "general";
  return key.split(".")[0];
}

export function isKnownGroup(group: string): group is KnownGroup {
  return (GROUPS as readonly string[]).includes(group);
}

/** Known groups in their set order, then any others by name. */
export function groupSettings(
  settings: ServerSetting[],
): [string, ServerSetting[]][] {
  const byGroup = new Map<string, ServerSetting[]>();
  for (const setting of settings) {
    if (HIDDEN_KEYS.includes(setting.key)) continue;
    const group = groupOf(setting.key);
    byGroup.set(group, [...(byGroup.get(group) ?? []), setting]);
  }
  const rank = (group: string) =>
    isKnownGroup(group) ? GROUPS.indexOf(group) : GROUPS.length;
  return [...byGroup.entries()].sort(
    ([a], [b]) => rank(a) - rank(b) || a.localeCompare(b),
  );
}
