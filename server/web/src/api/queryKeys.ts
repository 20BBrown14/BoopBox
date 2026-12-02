export interface PageParams {
  limit: number;
  offset: number;
}

export const queryKeys = {
  me: ["me"],
  inviteCheck: ["invite check"],
  permissions: ["permissions"],
  serverSettings: ["server settings"],
  devices: {
    all: ["devices"],
    list: (page: PageParams) => ["devices", "list", page] as const,
    detail: (id: string) => ["devices", id] as const,
  },
  users: {
    all: ["users"],
    list: (page: PageParams) => ["users", "list", page] as const,
    detail: (id: number) => ["users", id] as const,
    permissions: (id: number) => ["users", id, "permissions"] as const,
  },
} as const;
