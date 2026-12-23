import { http, HttpResponse } from "msw";
import type { components } from "../../api/schema";
import { sortRows } from "./sort";

type Device = components["schemas"]["DeviceOut"];
type DeviceStatus = components["schemas"]["DeviceStatusOut"];
type DevicePage = components["schemas"]["DevicePage"];
type DeviceCreate = components["schemas"]["DeviceCreate"];
type DeviceCreated = components["schemas"]["DeviceCreated"];
type DeviceUpdate = components["schemas"]["DeviceUpdate"];
type SecretOut = components["schemas"]["SecretOut"];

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
    status: null,
    ...overrides,
  };
}

export function statusFixture(
  overrides: Partial<DeviceStatus> = {},
): DeviceStatus {
  return {
    online: true,
    player: "playing",
    volume: 0.4,
    muted: false,
    slug: "boop/zelda",
    pos: 2,
    battery: 81,
    rssi: -63,
    uptime: 5321,
    commands: ["resume", "pause", "stop", "volume_up", "volume_down"],
    reported_at: "2026-01-02T03:04:05.000Z",
    ...overrides,
  };
}

export interface DevicesStore {
  devices: Device[];
  /** Ids no longer listed but still taken, as deleted devices' are. */
  deletedIds: string[];
  secretsIssued: number;
  /** "<id> <name>" per command accepted. */
  commandsSent: string[];
}

export function createDevicesStore(devices: Device[] = []): DevicesStore {
  return {
    devices: devices.map((device) => ({ ...device })),
    deletedIds: [],
    secretsIssued: 0,
    commandsSent: [],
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
  const find = (id: string) => store.devices.find((device) => device.id === id);
  const notFound = () => error(404, "not_found", "not found");

  return [
    http.get<never, never, DevicePage>("*/api/devices", ({ request }) => {
      const query = new URL(request.url).searchParams;
      const limit = Number(query.get("limit") ?? DEFAULT_LIMIT);
      const offset = Number(query.get("offset") ?? 0);
      const sorted = sortRows(store.devices, query, {
        name: (device) => (device.friendly_name ?? device.id).toLowerCase(),
        last_seen_at: (device) => device.last_seen_at,
      });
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
        if (!/^[a-z0-9_-]{1,32}$/.test(id) || id === "all") {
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
        const device = find(params.id);
        return device ? HttpResponse.json(device) : notFound();
      },
    ),

    http.patch<IdParams, DeviceUpdate, Device | ErrorBody>(
      "*/api/devices/:id",
      async ({ params, request }) => {
        const device = find(params.id);
        if (!device) return notFound();
        const body = await request.json();
        if ("friendly_name" in body) {
          device.friendly_name = body.friendly_name?.trim() || null;
        }
        if ("mqtt_account" in body) {
          device.mqtt_account = body.mqtt_account?.trim() || null;
        }
        if (body.revoked !== undefined) device.revoked = body.revoked;
        device.updated_at = new Date().toISOString();
        return HttpResponse.json(device);
      },
    ),

    http.delete<IdParams, never, ErrorBody>(
      "*/api/devices/:id",
      ({ params }) => {
        const device = find(params.id);
        if (!device) return notFound();
        store.devices = store.devices.filter((other) => other !== device);
        store.deletedIds.push(device.id);
        return new HttpResponse(null, { status: 204 });
      },
    ),

    ...(["ota-secret", "device-token"] as const).map((path) =>
      http.post<IdParams, never, SecretOut | ErrorBody>(
        `*/api/devices/:id/${path}`,
        ({ params }) => {
          const device = find(params.id);
          if (!device) return notFound();
          if (path === "ota-secret") device.ota_secret_set = true;
          else device.device_token_set = true;
          return HttpResponse.json(
            { secret: secret(path === "ota-secret" ? "ota" : "token") },
            { headers: { "Cache-Control": "no-store" } },
          );
        },
      ),
    ),

    http.post<IdParams, { name: string }>(
      "*/api/devices/:id/commands",
      async ({ params, request }) => {
        const device = find(params.id);
        if (!device) return notFound();
        const { name } = await request.json();
        if (!device.status?.online) {
          return error(409, "device_offline", "the box is offline");
        }
        if (!device.status.commands.includes(name)) {
          return error(409, "command_unsupported", "unsupported");
        }
        store.commandsSent.push(`${device.id} ${name}`);
        return new HttpResponse(null, { status: 202 });
      },
    ),
  ];
}
