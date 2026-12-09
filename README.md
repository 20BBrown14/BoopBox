# BoopBox

An open source, open-design, media-source-agnostic tap-and-play media box.

The BoopBox server bridges the fleet of boxes to media sources. It acts as an
MQTT client of a Mosquitto broker for the control channel, and serves audio over
HTTP by proxying from media sources (Jellyfin first). A box reads an NFC tag,
publishes a boop over MQTT, and the server resolves the tag to media and returns
a signed stream URL the box plays. The server also hosts OTA firmware updates for
the fleet, and a web UI for managing users, devices and server settings.

The Python server lives under [`server/`](server/) and the web UI under
[`server/web/`](server/web/). The box ↔ server MQTT message contract is
documented in [`server/docs/mqtt.md`](server/docs/mqtt.md).

## Development Guide

All commands run from the `server/` directory unless noted.

### Prerequisites

- Python 3.12
- Node 26 (the version is pinned in [`server/web/.nvmrc`](server/web/.nvmrc))
- Docker and Docker Compose (for the containerized run)

### Install dependencies

Create a virtual environment and install the project with its dev extras.

```bash
cd server
python3 -m venv .venv
source .venv/bin/activate
pip install -e '.[dev]'
```

Install the web UI's dependencies:

```bash
cd server/web
nvm use        # or any Node 26
npm ci
```

### Run locally (bare)

```bash
cd server
uvicorn app.main:create_app --factory --port 9685
```

This binds `127.0.0.1:9685`, matching the port the container serves on. Check the
health endpoint:

```bash
curl http://127.0.0.1:9685/health
```

Run bare like this, the server answers the API only. See "Web UI" below for the
UI.

### Run via Docker Compose

```bash
cd server
docker compose up --build
```

The container binds `0.0.0.0:9685` and Compose maps it to host port `9685`:

```bash
curl http://127.0.0.1:9685/health
```

The image builds the web UI and serves it at `http://<host>:9685/`.

This runs the app alone. The app is always just an MQTT **client**; it never
starts a broker. Point it at a broker with the `BOOPBOX_MQTT_*` settings, or
bring up the bundled broker with the profile below.

### Web UI

The UI is a React app in `server/web/`. It covers logging in, users and invites,
permissions, devices and server settings. Media sources, mappings and history
screens come later.

**How it's served.** The server serves the built UI at `/` from the directory
named by `BOOPBOX_WEB_DIR`. Paths under `/api`, `/stream`, `/ota`, `/firmware`,
`/health` and the API docs are never answered with the UI. When
`BOOPBOX_WEB_DIR` is unset the server runs API-only and logs that the UI is not
served. The Docker image builds the UI and sets `BOOPBOX_WEB_DIR` itself.

To serve a local build from a bare server:

```bash
cd server/web
npm run build
cd ..
BOOPBOX_WEB_DIR=web/dist uvicorn app.main:create_app --factory --port 9685
```

**Developing.** Run the server and the Vite dev server side by side:

```bash
# terminal 1
cd server
uvicorn app.main:create_app --factory --port 9685

# terminal 2
cd server/web
npm run dev
```

Open the address Vite prints (port 5173 by default). Vite proxies `/api` to
`http://127.0.0.1:9685`, so the browser sees one origin and the session cookie
and CSRF checks behave as they do in production.

**After changing a server route**, regenerate the UI's API types:

```bash
cd server/web
npm run gen:api
```

It runs the server's Python from `server/.venv`. Set `BOOPBOX_PYTHON` to use a
different interpreter. `npm run check` fails while the generated files are out
of date.

### MQTT broker: bundled vs external

The broker is a separate service. "Bundled vs external" is purely a Compose/env
choice — there is no app-side detection.

**Bundled broker** (local Mosquitto under the `bundled-broker` profile):

```bash
cd server
docker compose --profile bundled-broker up
```

This starts both the broker and the app. Before first run, provision the broker
accounts (see "Broker accounts & ACLs" below) and set these in `server/.env` so
the app reaches the bundled service:

```
BOOPBOX_MQTT_HOST=mosquitto
BOOPBOX_MQTT_PORT=1883
BOOPBOX_MQTT_USERNAME=boopbox-server
BOOPBOX_MQTT_PASSWORD=<server account password>
```

The app's reconnect loop tolerates a not-yet-up broker, so start ordering is a
nicety, not a requirement.

**External broker** (omit the profile):

```bash
cd server
docker compose up
```

No bundled broker starts. Point `BOOPBOX_MQTT_*` in `server/.env` at the admin's
broker and its credentials, or set them on the Server settings page.

#### Ports: local vs TLS

- **1883** — local/plain, the bundled-broker default.
- **8883** — TLS/remote. TLS and cert provisioning are **deferred** and not wired
  in this repo. The app already supports `BOOPBOX_MQTT_TLS` + `BOOPBOX_MQTT_TLS_CA`
  for when an admin fronts the broker with TLS; fuller production/fleet deployment
  is out of scope here.

#### Broker config & ACL files

The bundled broker's config lives under `server/mosquitto/`:

- `mosquitto.conf` — listener on 1883, `allow_anonymous false`, and pointers to
  the password and ACL files. Authenticated usernames are required so the ACL
  pattern can key on `%u`.
- `aclfile` — the topic ACLs (see below). ACLs live entirely in the broker; the
  app enforces nothing.
- `password_file.example` — a documented sample. Generate the real
  `server/mosquitto/password_file` with `mosquitto_passwd` (it holds hashed
  secrets and is gitignored).

Compose mounts these read-only into the container at
`/mosquitto/config/{mosquitto.conf,aclfile,password_file}` and persists broker
data in `server/mosquitto-data/`.

#### Broker accounts & ACLs

Two kinds of account:

- **Server account** — one user with broad read/write across `boopbox/#`. It
  talks to every device and owns the broadcast publish. Its username must match
  `BOOPBOX_MQTT_USERNAME` (the sample uses `boopbox-server`).
- **Per-device box accounts** — one per box, whose **username is its device id**.
  Each box is confined to its own `boopbox/<id>/#` subtree: it may publish only
  its `boop`/`version`, read only its `play`/`error`/`cmd`, and may **read** the
  broadcast `boopbox/all/cmd` but never publish there. The per-device publish
  restriction is the security priority — without it a leaked box credential could
  inject commands to other devices or the `cmd`/`flash` channel.

Generate the password file (hashed; keep it out of git):

```bash
cd server
# Server account (must match BOOPBOX_MQTT_USERNAME)
mosquitto_passwd -c mosquitto/password_file boopbox-server
# Each box, by the device id it was added with in the UI
mosquitto_passwd mosquitto/password_file <device-id>
```

Replace the `boopbox-server` placeholder in `mosquitto/aclfile` if you use a
different server username. Use placeholders in committed files; never commit real
secrets.

### Run tests

```bash
cd server
pytest
```

```bash
cd server/web
npm run check
```

`npm run check` runs the web UI's format check, the generated-API check, the
type check, lint and the Vitest tests, and prints a summary.

### Lint and format

```bash
cd server
ruff check
ruff format
```

Ruff handles both linting and formatting. Use `ruff format --check` to verify
formatting without writing changes.

For the web UI:

```bash
cd server/web
npm run lint
npm run format
```

## First run

1. Copy `server/.env.example` to `server/.env`. Set `BOOPBOX_SECRET_KEY` (see
   "Generating `BOOPBOX_SECRET_KEY`") and the owner's
   `BOOPBOX_DEFAULT_USERNAME` / `BOOPBOX_DEFAULT_PASSWORD`.
2. Start the server and open the UI at `http://<host>:9685/`. Log in as the
   owner. The server asks for a new password before anything else; the
   `BOOPBOX_DEFAULT_*` values are ignored once the owner exists.
3. On **Server settings**, set **Public address** (`public_base_url`) to the
   address boxes and browsers use to reach the server. Invite links and stream
   URLs are built on it, so the default `http://127.0.0.1:9685` only works on the
   server's own machine. Set the MQTT settings here too, unless they come from
   `.env`. MQTT changes take effect after a restart.
4. On **Devices**, add each box. Its OTA secret and device token are shown once;
   put them in the box's firmware (see "Provisioning a box").
5. On **Users**, add people and send each an invite link. They pick a username
   and password when they open it. Grant permissions on the user's panel; the
   owner can do everything.
6. Add a media source and mappings (see "Media sources and mappings").

## Testing audio

The firmware's web UI has an **Audio Test** section: a URL field, a volume slider and a
Play button. The box fetches the URL itself, so the file just has to be reachable over
the network. The easiest way is to serve `test-audio/` from your machine.

### 1. Start the file server

```sh
cd test-audio
python -m http.server 8000
```

Leave it running. Find your machine's LAN IP with `ip -4 addr` (Linux) or
`ipconfig getifaddr en0` (macOS).

If your machine has a firewall, it must let the box in on port 8000. For example, with
nftables (temporary, gone on reboot):

```sh
sudo nft insert rule inet filter input ip saddr <box-ip> tcp dport 8000 accept
```

### 2. Play it from the test page

1. Open the box's web UI at `http://<box-ip>/`. The box's IP is in your router's client
   list, or in the serial log after it joins Wi-Fi.
2. In **Audio Test**, set **Test Audio URL** to
   `http://<your-ip>:8000/beeps_sweep.mp3`.
3. Set **Volume** (0–100; 100 is the firmware's safety cap, not full power).
4. Press **Play Test Audio**.

You should hear three short beeps, a pause, then a sweep from low to high. If you hear
only two beeps, the start of playback is being clipped.

### Test files

| File | What it's for |
|---|---|
| `beeps_sweep.mp3` | Stereo MP3, the default check |
| `beeps_sweep.wav` | Mono WAV, rules out the MP3 decoder |
| `beeps_sweep_mono.mp3` | Mono MP3, reproduces a known issue: it does **not** play on ESPHome 2026.6.5 |

### Using your own music

Drop files into `test-audio/` and use `http://<your-ip>:8000/<file>`. The folder is
gitignored, so personal music is never committed by accident (only the clips above are
tracked). Write spaces in file names as `%20` in the URL, e.g. `01%20Song.mp3`.

Supported: stereo MP3, WAV, FLAC, Opus. Not supported: mono MP3 (see above), AAC/M4A,
Ogg Vorbis. HTTPS URLs and redirects work too.

## Configuration reference

Configuration is split by nature of the data:

- `.env` — secrets and deploy-specific values that must exist before the
  database opens. Gitignored, never committed. Copy
  [`server/.env.example`](server/.env.example) to `server/.env` and fill it in.
- **Server settings** — everything else (MQTT, public address, sign-in limits,
  retention, backups, OTA version). Stored in the database and edited on the
  UI's Server settings page, which needs the `server_settings.manage`
  permission. Any of them can be pinned from `.env` instead (see "Setting
  overrides"); a pinned setting is read-only in the UI.
- **Users, devices, media sources and mappings** — rows in the database.

### Media sources and mappings

There is no UI or API for media sources and mappings yet. Until there is, add
them to the database directly with `sqlite3`, then store the source's credential
with the `boopbox` command. The server reads these rows on every boop, so no
restart is needed.

> **Warning.** Direct SQL skips the app's own checks. Follow the rules below
> exactly: a source's `name_key` is its name in lowercase, `base_url` has no
> trailing slash, and a slug is lowercase `a-z 0-9 / _ -`. Stop and back up the
> database first if you're unsure.

The database is `BOOPBOX_DB_PATH`; under Docker Compose it's
`server/app-data/boopbox.db` on the host. Keep the server running or stopped,
but run `sqlite3` on the same machine (never over a network share).

**1. Add a Jellyfin source.** `settings` is a JSON object; Jellyfin reads an
optional `user_id` from it, for servers whose item lookups need a user context.

```sql
INSERT INTO media_sources (type, name, name_key, base_url, settings, created_at, updated_at)
VALUES ('jellyfin', 'Jellyfin', 'jellyfin', 'http://jellyfin:8096', '{}',
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
SELECT id FROM media_sources WHERE name_key = 'jellyfin';
```

**2. Store its API key**, using the id from step 1. The command prompts for the
key, or reads it from stdin, and stores it encrypted with `BOOPBOX_SECRET_KEY`:

```bash
cd server
boopbox set-source-secret 1                              # bare
docker compose exec app boopbox set-source-secret 1      # Docker Compose
```

`--clear` removes a stored key.

**3. Add a mapping** from a tag's slug (the text written to the tag, e.g.
`boop/zelda`) to one or more entries. An entry's `item` is the opaque id on the
source. `kind` is `item` for a single track, or `collection` for a Jellyfin
collection, playlist or album, which the server flattens to its audio tracks.

```sql
INSERT INTO mappings (slug, name, created_at, updated_at)
VALUES ('boop/zelda', 'Zelda', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

INSERT INTO mapping_entries (mapping_id, source_id, item, kind, position, created_at, updated_at)
VALUES ((SELECT id FROM mappings WHERE slug = 'boop/zelda'), 1,
        'REPLACE_WITH_JELLYFIN_ITEM_ID', 'collection', 0,
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
```

A mapping plays on every box by default (`all_devices = 1`). With several
entries, `play_order` (`random`, the default, or `sequential`) picks which one
plays; number their `position` from 0.

Jellyfin credentials and URLs stay server-side: they never appear in a `play`
command or the signed `/stream` URL, and upstream errors are returned to the box
as generic codes (`item_unavailable` / `source_unavailable`) with no upstream
detail.

### OTA firmware directory

The server hosts built firmware `.bin` files at `/firmware`. The directory is set
by `BOOPBOX_FIRMWARE_DIR` (default `firmware-bins`, relative to the working
directory). This is distinct from the repo's `firmware/` directory, which holds
ESPHome *source* YAML; the server serves built bins and does not build firmware.

Layout the admin must follow:

```
<firmware_dir>/esp32s3/boopbox-0.1.0.bin   # one chip subdir per chip family
<firmware_dir>/esp32s3/boopbox-0.2.0.bin   # older versions may be kept for rollback
```

- One **chip subfolder** per chip family. Only `esp32s3` (→ `ESP32-S3`) is supported;
  unknown subfolders are skipped.
- Bin naming: `boopbox-<version>.bin`. The server locates the bin whose version
  matches `ota.manifest_version` in each chip dir.

To publish a build: drop the new bin in the chip subdir and set
`ota.manifest_version` to its version, either as **Firmware version for boxes**
on the Server settings page or with `BOOPBOX_OTA_MANIFEST_VERSION`.

The hosted `/firmware/manifest.json` is generated from these bins and exists for
**browser-based provisioning** (ESP-Web-Tools flashing a fresh box over USB).
On-device updates are **server-pushed** over MQTT, not polled from this manifest.

The bin fetch at `/firmware/<chip>/boopbox-<version>.bin` requires **per-device
HTTP Basic auth**: the username is the device id and the password is the device's
OTA secret (checked against a stored hash; a revoked device is refused). The
generated `/firmware/manifest.json` stays **public** — it is USB-side
provisioning metadata, not a box-authenticated fetch. See "Provisioning a box"
for where device secrets come from.

#### Testing OTA end to end

The box firmware (`firmware/BoopBox_v0.3.3.yaml`) handles `get_version` and
`flash` on `boopbox/<id>/cmd`, and `get_version` on `boopbox/all/cmd`. On
`flash` it downloads `${server_base_url}<url>` over HTTP Basic (device id plus
the OTA secret) and verifies the md5 before rebooting.

Setup, with `<server>` as the host the box can reach:

1. Add the box on the UI's Devices page with the same id as the firmware's
   `device_id` substitution, and put its OTA secret in `firmware/secrets.yaml`
   as `boopbox_ota_secret` (gitignored).
2. Build the baseline and the target from the same YAML, overriding the
   substitutions as needed (`mqtt_broker`, `mqtt_port`, `server_base_url`,
   `firmware_version`). The target must be the OTA-format bin
   (`firmware.ota.bin`), not the factory image.
   e.g. `esphome -s firmware_version 0.4.0 compile BoopBox_v0.3.3.yaml`, then
   take `.esphome/build/boopbox/.pioenvs/boopbox/firmware.ota.bin`.
3. Put the target at `server/firmware-bins/esp32s3/boopbox-<target>.bin` (bins
   there are gitignored; compose mounts the dir at `/firmware-bins`) and set
   `ota.manifest_version` to `<target>` (see above). No restart is needed.
4. Flash the baseline over USB once. It reports its version on connect, which
   already triggers the flash if it is stale.
5. To re-trigger manually, run `server/scripts/ota_trigger.sh [device_id]`
   (reads the login from `.env`; `BASE=` overrides the URL), or:

```
TOKEN=$(curl -s -X POST http://<server>:9685/api/auth/token \
  -H 'Content-Type: application/json' \
  -d '{"username":"<user>","password":"<pass>"}' | jq -r .access_token)
curl -X POST http://<server>:9685/api/ota/update \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"device_id":"boop-test"}'
```

The server logs `ota: flashing ...`, the box fetches the bin and reboots, and
its next `version` report shows the target.

### Authentication

The server recognizes three separate credentials, each accepted only on its own
surface. A credential for one principal is never valid for another.

| Principal | Credential | Presented as | Guards |
|-----------|-----------|--------------|--------|
| User (UI/API) | JWT from `POST /api/auth/login` (browser) or `POST /api/auth/token` (scripts) | Session cookie plus `X-CSRF-Token` header, or `Authorization: Bearer <jwt>` | Every human route under `/api`. |
| Device — OTA | Per-device OTA secret | HTTP Basic password (username = device id) | Firmware bin fetch (`/firmware/<chip>/…bin`). |
| Device — API | Per-device device token | `Authorization: Bearer <token>` (+ `X-Device-Id`) | Device-facing API routes. |

**User auth.** Users are stored in the SQLite database. On first run, while no
user exists, the server creates the owner account from
`BOOPBOX_DEFAULT_USERNAME` / `BOOPBOX_DEFAULT_PASSWORD`; both are ignored after
that. The owner must change that password at first login. Everyone else joins
through an invite link from the Users page.

- The UI logs in with `POST /api/auth/login`, which sets an httpOnly session
  cookie holding the JWT. Every write from the browser also sends the
  `X-CSRF-Token` header, copied from the `boopbox_csrf` cookie.
- Scripts use `POST /api/auth/token` with `{"username", "password"}`, which
  returns a JWT and `must_change_password`. Present it as a bearer token. Any
  failure is the same generic `401`.
- `POST /api/auth/password` with `{"current_password", "new_password"}` changes
  your own password. Until it is called, a user who must change their password
  gets `403` on every other user route.
- Tokens are HS256, signed with the generated `secrets.auth_token` setting, and
  last `auth.token_lifetime_hours` (8 by default). A password change revokes the
  user's other tokens, and `POST /api/auth/logout-all` revokes them all.
- After `auth.lockout_threshold` wrong passwords (5 by default) within
  `auth.lockout_minutes` (15), the login is locked for `auth.lockout_minutes`.
- What a user can do is set by permissions granted on their panel in the UI.
  The owner holds every permission.

**Device auth.** Each device holds two independent secrets, stored server-side
only as SHA-256 hashes on the device row and checked in constant time. A revoked
device (`revoked` flag) is refused on both immediately, server-side, with no box
interaction. The two secrets are deliberately distinct so a leak of one (the OTA
secret is the more log-exposed) cannot authorize the other.

#### Provisioning a box

1. On the UI's Devices page, add the box with its device id. The id must match
   the firmware's `device_id` substitution and can't be changed later.
2. The UI shows the box's OTA secret and device token once. Put them in
   `firmware/secrets.yaml` as `boopbox_ota_secret` and `boopbox_device_token`
   (see `firmware/secrets.yaml.example`). The firmware doesn't read
   `boopbox_device_token` yet, but keep it for when it does.
3. Create the box's broker account with the device id as its username (see
   "Broker accounts & ACLs").
4. Flash the box.

A lost secret can't be shown again. Regenerate it from the box's panel and
reflash. Revoking a box in the panel refuses both of its secrets at once.

Transport security (HTTPS/mTLS) is out of scope for now and is expected to be
terminated ahead of the server. Keep reverse-proxy and application logs from
capturing the `Authorization` header, since the OTA secret rides in it.

### `.env` reference

All variables use the `BOOPBOX_` prefix. Values tagged **(secret)** must never be
committed. Keep them in `.env`. Everything else is a server setting stored in the
database and edited on the Server settings page.

| Variable | Default | Notes |
|----------|---------|-------|
| `BOOPBOX_SECRET_KEY` | — (required unless `BOOPBOX_SECRET_KEYS_FILE` is set) | **(secret)** Encrypts the secrets stored in the database. 32 random bytes, base64url; `boopbox generate-key` prints one. Keep a copy outside the database. |
| `BOOPBOX_SECRET_KEYS_FILE` | empty | Alternative to `BOOPBOX_SECRET_KEY`: a file with one key per line, the first active. Wins when both are set. |
| `BOOPBOX_DEFAULT_USERNAME` | empty | Owner username, used only on first run while no user exists. Required then. |
| `BOOPBOX_DEFAULT_PASSWORD` | empty | **(secret)** Owner's first-login password (12–128 characters), used only on first run. Must be changed at first login. |
| `BOOPBOX_DB_PATH` | `boopbox.db` | SQLite file path. |
| `BOOPBOX_FIRMWARE_DIR` | `firmware-bins` | Directory of built OTA `.bin` files the `/firmware` host serves. See the OTA firmware directory section for layout. Distinct from the repo's `firmware/` ESPHome-source dir. |
| `BOOPBOX_WEB_DIR` | empty | Directory of the built web UI. Empty runs API-only. The Docker image sets it. |
| `BOOPBOX_LOG_LEVEL` | `INFO` | Python log level for the server. |
| `BOOPBOX_BROKER_HOST_PORT` | `1884` | Host port for the bundled broker. Read by Docker Compose, not the server. |

**Setting overrides.** Any server setting can be pinned from the environment as
`BOOPBOX_` plus its key upper-cased with `.` replaced by `_` (`mqtt.host` is
`BOOPBOX_MQTT_HOST`). The environment wins over the database, and the UI shows
a pinned setting as read-only with the variable's name. An empty value counts
as unset, and an invalid one fails startup. The ones most often set:

| Variable | Default | Notes |
|----------|---------|-------|
| `BOOPBOX_MQTT_HOST` | `localhost` | Broker host the server connects to. |
| `BOOPBOX_MQTT_PORT` | `1883` | Broker port. |
| `BOOPBOX_MQTT_USERNAME` | empty | Broker username; empty connects anonymously. |
| `BOOPBOX_MQTT_PASSWORD` | empty | **(secret)** Broker password. Held in memory only when set here. |
| `BOOPBOX_MQTT_TLS` | `false` | Enable TLS to the broker. |
| `BOOPBOX_MQTT_TLS_CA` | empty | PEM text of the broker's CA certificate when TLS is on. |
| `BOOPBOX_PUBLIC_BASE_URL` | `http://127.0.0.1:9685` | URL boxes and browsers use to reach the server; used verbatim to build signed `/stream` URLs and invite links. |
| `BOOPBOX_OTA_MANIFEST_VERSION` | empty | Target firmware version. No manifest is served while empty. |

The MQTT settings are live runtime config: the server opens an MQTT connection to
the broker at startup and subscribes to `boopbox/+/boop`, so the broker must be
reachable with these settings for boops to be answered. A change to them takes
effect at the next restart. `public_base_url` is used to build the signed stream
URL returned in each `play`.

For the **bundled** broker, set `BOOPBOX_MQTT_HOST=mosquitto` (the Compose
service name), `BOOPBOX_MQTT_PORT=1883`, and the server account
`BOOPBOX_MQTT_USERNAME` / `BOOPBOX_MQTT_PASSWORD` you provisioned with
`mosquitto_passwd`. For an **external** broker, point `BOOPBOX_MQTT_HOST` at the
admin's broker and set its credentials (and `BOOPBOX_MQTT_TLS` + CA if it fronts
TLS). See "MQTT broker: bundled vs external" above.

#### Generating `BOOPBOX_SECRET_KEY`

The key is 32 random bytes, base64url-encoded. Generate one with either:

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(32))"
```

```bash
docker compose run --rm app boopbox generate-key
```

Paste the output into `BOOPBOX_SECRET_KEY` in `.env`. Without it the secrets
stored in the database can't be decrypted, so keep a copy somewhere safe. The
stream and login-token signing secrets are generated by the server and stored
encrypted with this key.

### Database

Users, devices, settings and history are stored in a SQLite database at
`BOOPBOX_DB_PATH` (default `boopbox.db`), created at startup. Keep this file on a **local** filesystem:
SQLite WAL mode relies on local file locking and can corrupt or misbehave on a
networked filesystem (NFS, SMB).
