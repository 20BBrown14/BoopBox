import { http, HttpResponse } from "msw";
import type { components } from "../../api/schema";

type Catalog = components["schemas"]["PermissionCatalogOut"];
type GrantsIn = components["schemas"]["GrantsIn"];
type UserGrants = components["schemas"]["UserGrantsOut"];

interface ErrorBody {
  code: string;
  message: string;
  field?: string;
}

type IdParams = { id: string };

export function catalogFixture(overrides: Partial<Catalog> = {}): Catalog {
  return {
    permissions: [
      { id: "users.manage", scope: "global" },
      { id: "devices.manage", scope: "global" },
      { id: "mappings.edit", scope: "global" },
      { id: "device.view", scope: "both" },
      { id: "device.control", scope: "both" },
      { id: "device.manage", scope: "both" },
    ],
    devices: [{ id: "kitchen", friendly_name: "Kitchen", revoked: false }],
    ...overrides,
  };
}

export interface PermissionsStore {
  catalog: Catalog;
  /** Stored grants by user id. The owner (id 1) has none stored. */
  grants: Map<number, GrantsIn>;
  ownerId: number;
}

export function createPermissionsStore(
  grants: Record<number, GrantsIn> = {},
  catalog: Catalog = catalogFixture(),
): PermissionsStore {
  return {
    catalog,
    grants: new Map(
      Object.entries(grants).map(([id, set]) => [Number(id), set] as const),
    ),
    ownerId: 1,
  };
}

/** Install with `server.use(...permissionsHandlers(store))`. */
export function permissionsHandlers(store: PermissionsStore) {
  const read = (id: number): UserGrants =>
    id === store.ownerId
      ? {
          is_owner: true,
          global: store.catalog.permissions.map(({ id }) => id).sort(),
          devices: {},
        }
      : {
          is_owner: false,
          global: [],
          devices: {},
          ...store.grants.get(id),
        };

  return [
    http.get<never, never, Catalog>("*/api/permissions", () =>
      HttpResponse.json(store.catalog),
    ),

    http.get<IdParams, never, UserGrants>(
      "*/api/users/:id/permissions",
      ({ params }) => HttpResponse.json(read(Number(params.id))),
    ),

    http.put<IdParams, GrantsIn, UserGrants | ErrorBody>(
      "*/api/users/:id/permissions",
      async ({ params, request }) => {
        const id = Number(params.id);
        if (id === store.ownerId) {
          return HttpResponse.json(
            {
              code: "invalid_request",
              message: "the owner's permissions can't be changed",
            },
            { status: 422 },
          );
        }
        store.grants.set(id, await request.json());
        return HttpResponse.json(read(id));
      },
    ),
  ];
}
