import type { operations } from "./schema";

type ListQuery<Op extends keyof operations> = NonNullable<
  operations[Op]["parameters"]["query"]
>;

export type DeviceListQuery = ListQuery<"list_devices_api_devices_get">;
export type MappingListQuery = ListQuery<"list_mappings_api_mappings_get">;
export type SourceListQuery = ListQuery<"list_sources_api_sources_get">;
export type TagListQuery = ListQuery<"list_tags_api_tags_get">;
export type SourceItemsQuery = Pick<
  ListQuery<"browse_source_api_sources__source_id__items_get">,
  "parent" | "search"
>;
export type UserListQuery = ListQuery<"list_users_api_users_get">;

export const queryKeys = {
  me: ["me"],
  inviteCheck: ["invite check"],
  permissions: ["permissions"],
  serverSettings: ["server settings"],
  sourceTypes: ["source types"],
  devices: {
    all: ["devices"],
    list: (query: DeviceListQuery) => ["devices", "list", query] as const,
    detail: (id: string) => ["devices", id] as const,
  },
  mappings: {
    all: ["mappings"],
    list: (query: MappingListQuery) => ["mappings", "list", query] as const,
    detail: (id: number) => ["mappings", id] as const,
  },
  sources: {
    all: ["sources"],
    list: (query: SourceListQuery) => ["sources", "list", query] as const,
    detail: (id: number) => ["sources", id] as const,
    items: (id: number, query: SourceItemsQuery) =>
      ["sources", id, "items", query] as const,
  },
  tags: {
    all: ["tags"],
    list: (query: TagListQuery) => ["tags", "list", query] as const,
    detail: (id: number) => ["tags", id] as const,
  },
  users: {
    all: ["users"],
    list: (query: UserListQuery) => ["users", "list", query] as const,
    detail: (id: number) => ["users", id] as const,
    permissions: (id: number) => ["users", id, "permissions"] as const,
  },
} as const;
