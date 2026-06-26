# Deploying to Railway

Deep Scatter deploys as **two app services from this one repo**, one process each,
plus **two managed data services** (Postgres + MinIO) backing the tile cache:

| Service    | Root Dir   | Dockerfile           | Exposure | Listens on         |
| ---------- | ---------- | -------------------- | -------- | ------------------ |
| `web`      | `/`        | `Dockerfile`         | Public   | Railway `$PORT`    |
| `service`  | `/service` | `service/Dockerfile` | Private  | `8000` (IPv6 `::`) |
| `Postgres` | —          | Railway database     | Private  | `5432`             |
| `MinIO`    | —          | Railway template     | Private  | `9000` (S3 API)    |

The browser only ever talks to `web`. Bun (`server.ts`) serves the SPA and
reverse-proxies `/api/*` to `service` over Railway's private network — so there's
no CORS, and the backend is never publicly exposed. No gateway container: Railway's
edge already terminates TLS and routes public traffic.

`service` owns the terrain-tile cache: the first request for a tile is fetched from
Stadia, stored in MinIO with a metadata row in Postgres, and every later request
(any user) is served from MinIO — so Stadia is hit at most once per tile. Tiles are
requested by the browser at `/api/tiles/terrain/*` and ride the same `/api` proxy.

```
Internet ──TLS──▶ web (public)
                   ├─ /        → static SPA
                   └─ /api/*   → service.railway.internal:8000  (private, IPv6)
```

## One-time setup

Create one Railway project containing the two app services (both pointed at this
repo) plus the two data services.

### 1. Data services (Postgres + MinIO) — create first

- **Postgres:** Railway → **New → Database → Add PostgreSQL**. It exposes a
  `DATABASE_URL` reference variable used below. Keep it private.
- **MinIO:** Railway → **New → Template → MinIO** (S3-compatible). Keep it private.
  Set `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD`, note its private host
  (`${{MinIO.RAILWAY_PRIVATE_DOMAIN}}:9000`), and create a bucket (e.g.
  `deep-scatter-tiles`) via its console — or let `service` create it on boot
  (`ensure_bucket` runs at startup).

### 2. `service` (backend)

- **Settings → Root Directory:** `/service` (it builds `service/Dockerfile` via `service/railway.toml`).
- **Networking:** do **not** generate a public domain. Keep it private.
- **Variables:**
  - `PORT=8000` — pins the private address so `web` can target it deterministically.
  - `DATABASE_URL=${{Postgres.DATABASE_URL}}` — cache metadata
    (`cached_assets` / `impact_sites` / `site_assets`). The service coerces the
    DSN to asyncpg automatically.
  - `S3_ENDPOINT_URL=http://${{MinIO.RAILWAY_PRIVATE_DOMAIN}}:9000`,
    `S3_ACCESS_KEY=${{MinIO.MINIO_ROOT_USER}}`,
    `S3_SECRET_KEY=${{MinIO.MINIO_ROOT_PASSWORD}}`,
    `S3_BUCKET=deep-scatter-tiles`, `S3_REGION=us-east-1` — the tile object store.
  - `STADIA_KEY=<your Stadia Maps API key>` — used server-side to fetch terrain
    tiles before caching them. Read at runtime, never shipped to the browser.
    Locally it lives in `.env` (see `.env.example`).
- It already binds IPv6 (`--host ::` in the Dockerfile), which Railway's IPv6-only
  private network requires.

> If `DATABASE_URL` or `S3_ENDPOINT_URL` is left unset, the tile route still works
> but falls back to proxying Stadia directly with no caching — handy for a quick
> deploy, but every request hits Stadia.

### 3. `web` (frontend)

- **Settings → Root Directory:** `/` (builds the root `Dockerfile` via `railway.toml`).
- **Networking → Generate Domain** (this is the public URL). Railway injects `PORT`;
  `server.ts` already binds `0.0.0.0:$PORT`.
- **Variables:**
  - `DEEP_SCATTER_BACKEND_URL=http://${{service.RAILWAY_PRIVATE_DOMAIN}}:8000`
    — a [reference variable](https://docs.railway.com/guides/variables#reference-variables)
    that resolves to the backend's private host (e.g.
    `http://deepscatter-service.railway.internal:8000`). Match the port to `service`'s `PORT`.

That's it. Pushes to the connected branch build and deploy each service
independently; they scale independently.

## Health checks

Both services expose `/healthz`, wired via the `healthcheckPath` in each
`railway.toml`. (`web`'s `/healthz` is served directly by Bun and does **not**
proxy to the backend, so the frontend stays healthy even if the backend is down.)

## Verifying after deploy

```bash
curl https://<web-domain>/healthz            # {"ok":true}
curl https://<web-domain>/api/landings?limit=1   # proxied to the backend
curl -I https://<web-domain>/api/tiles/terrain/10/512/512.png   # 200, image/png
```

The first tile request populates Postgres + MinIO; repeat it and confirm it no
longer shows up as a Stadia fetch in the `service` logs.

A `502 {"error":"DEEP_SCATTER_BACKEND_URL is not configured"}` means `web` is missing
`DEEP_SCATTER_BACKEND_URL`; `upstream service unreachable` means it can't reach `service`
(check `service` is deployed, `PORT=8000`, and the reference variable resolved).

## Local parity

`docker-compose.yml` runs the same shape locally — the two app containers plus
`postgres` and `minio` (with a one-shot `createbuckets`) for the tile cache, so the
caching path is exercised identically to prod. The frontend proxies `/api` to the
`service` container. Put your `STADIA_KEY` in `.env` (copy `.env.example`); the
Postgres/MinIO creds are baked into the compose file as local throwaways. Compose
is **not** used by Railway — each service builds from its Dockerfile. See the
compose file header for commands; the MinIO console is at http://localhost:9001.
