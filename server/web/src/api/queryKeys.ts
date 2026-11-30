export interface PageParams {
  limit: number;
  offset: number;
}

export const queryKeys = {
  me: ["me"],
  inviteCheck: ["invite check"],
  users: {
    all: ["users"],
    list: (page: PageParams) => ["users", "list", page] as const,
    detail: (id: number) => ["users", id] as const,
  },
} as const;
