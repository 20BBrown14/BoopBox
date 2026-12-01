import { http, HttpResponse } from "msw";
import type { components } from "../../api/schema";

type Device = components["schemas"]["DeviceOut"];
type DevicePage = components["schemas"]["DevicePage"];
type DeviceCreate = components["schemas"]["DeviceCreate"];
type DeviceCreated = components["schemas"]["DeviceCreated"];

interface ErrorBody {
  code: string;
  message: string;
  field?: string;
}

type IdParams = { id: string };

const DEFAULT_LIMIT = 50;

export function deviceFixture(overrides: Partial<Device> = {}): Device {
  return {
    id: "kitchen",
    friendly_name: "Kitchen",
    mqtt_account: null,
    revoked: false,
    last_seen_at: "2026-01-02T03:04:05.000Z",
    firmware_version: "0.3.3",
    ota_secret_set: true,
    device_token_set: true,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

export interface DevicesStore {
  devices: Device[];
  /** Ids no longer listed but still taken, as deleted devices' are. */
  deletedIds: string[];
  secretsIssued: number;
}

export function createDevicesStore(devices: Device[] = []): DevicesStore {
  return {
    devices: devices.map((device) => ({ ...device })),
    deletedIds: [],
    secretsIssued: 0,
  };
}

function error(status: number, code: string, message: string, field?: string) {
  return HttpResponse.json<ErrorBody>(
    { code, message, ...(field === undefined ? {} : { field }) },
    { status },
  );
}

/** Install with `server.use(...devicesHandlers(store))`. */
export function devicesHandlers(store: DevicesStore = createDevicesStore()) {
  const secret = (kind: string) => `${kind}-secret-${++store.secretsIssued}`;

  return [
    http.get<never, never, DevicePage>("*/api/devices", ({ request }) => {
      const query = new URL(request.url).searchParams;
      const limit = Number(query.get("limit") ?? DEFAULT_LIMIT);
      const offset = Number(query.get("offset") ?? 0);
      const sorted = [...store.devices].sort((a, b) =>
        a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
      );
      return HttpResponse.json({
        items: sorted.slice(offset, offset + limit),
        total: sorted.length,
        limit,
        offset,
      });
    }),

    http.post<never, DeviceCreate, DeviceCreated | ErrorBody>(
      "*/api/devices",
      async ({ request }) => {
        const body = await request.json();
        const id = body.id.trim();
        if (!/^[a-z0-9_-]{1,32}$/.test(id)) {
          return error(422, "invalid_request", "bad id", "id");
        }
        const taken =
          store.deletedIds.includes(id) ||
          store.devices.some((device) => device.id === id);
        if (taken) return error(409, "conflict", "id is taken", "id");
        const now = new Date().toISOString();
        const device = deviceFixture({
          id,
          friendly_name: body.friendly_name ?? null,
          mqtt_account: body.mqtt_account ?? null,
          last_seen_at: null,
          firmware_version: null,
          created_at: now,
          updated_at: now,
        });
        store.devices.push(device);
        return HttpResponse.json(
          {
            device,
            ota_secret: secret("ota"),
            device_token: secret("token"),
          },
          { status: 201, headers: { "Cache-Control": "no-store" } },
        );
      },
    ),

    http.get<IdParams, never, Device | ErrorBody>(
      "*/api/devices/:id",
      ({ params }) => {
        const device = store.devices.find((other) => other.id === params.id);
        return device
          ? HttpResponse.json(device)
          : error(404, "not_found", "not found");
      },
    ),
  ];
}
