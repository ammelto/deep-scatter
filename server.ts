/**
 * Production server. Serves the built SPA from ./dist, proxies `/api/*` to the
 * backend service (so the browser sees a single origin — no CORS, backend stays
 * private), and exposes the `/debug_ingest` route for agentic debugging. Runs on
 * Bun (`bun server.ts`), so there are no extra runtime dependencies.
 *
 * Terrain tiles are NOT handled here: they're requested at `/api/tiles/terrain/...`
 * and ride the `/api` proxy to the Python service, which owns the Stadia key and
 * the Postgres/S3 tile cache.
 */
import { join, normalize } from "node:path";
import { clearDebugEvents, listDebugEvents, recordDebugEvent } from "./src/server/debugIngest.ts";

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "0.0.0.0";
const DIST_DIR = join(import.meta.dir, "dist");

// Backend origin for the `/api` proxy. On Railway this is the backend's private
// address, e.g. http://deepscatter-service.railway.internal:8000; in compose,
// http://service:8000. Must include the scheme (http://).
const BACKEND_URL = process.env.DEEP_SCATTER_BACKEND_URL?.replace(/\/$/, "");

const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "cache-control": "no-store" },
  });

async function handleDebugIngest(req: Request): Promise<Response> {
  const url = new URL(req.url);

  switch (req.method) {
    case "GET": {
      const limit = Number(url.searchParams.get("limit") ?? 50);
      return json({ events: listDebugEvents(limit) });
    }
    case "POST": {
      let payload: unknown;
      try {
        payload = await req.json();
      } catch {
        payload = await req.text();
      }
      const event = recordDebugEvent(payload, {
        source: req.headers.get("x-debug-source"),
        level: req.headers.get("x-debug-level"),
      });
      return json({ ok: true, id: event.id }, 201);
    }
    case "DELETE":
      return json({ ok: true, cleared: clearDebugEvents() });
    default:
      return new Response("Method Not Allowed", { status: 405 });
  }
}

/**
 * Reverse-proxy an `/api/*` request to the backend service, forwarding method,
 * query, headers, and body and streaming the response straight back. This is the
 * production counterpart to the Vite dev proxy, so dev and prod route identically.
 */
async function proxyApi(req: Request, url: URL): Promise<Response> {
  if (!BACKEND_URL) {
    return json({ error: "DEEP_SCATTER_BACKEND_URL is not configured" }, 502);
  }

  const headers = new Headers(req.headers);
  headers.delete("host"); // let the upstream set its own Host

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  try {
    const upstream = await fetch(`${BACKEND_URL}${url.pathname}${url.search}`, {
      method: req.method,
      headers,
      body: hasBody ? await req.arrayBuffer() : undefined,
      redirect: "manual",
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: upstream.headers,
    });
  } catch (err) {
    return json({ error: `upstream service unreachable: ${String(err)}` }, 502);
  }
}

async function serveStatic(pathname: string): Promise<Response> {
  // Normalize and confine to DIST_DIR to prevent path traversal.
  const rel = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  const filePath = join(DIST_DIR, rel === "/" ? "index.html" : rel);

  if (filePath.startsWith(DIST_DIR)) {
    const file = Bun.file(filePath);
    if (await file.exists()) return new Response(file);
  }

  // SPA fallback: hand unknown routes to the client app.
  return new Response(Bun.file(join(DIST_DIR, "index.html")), {
    headers: { "content-type": "text/html" },
  });
}

const server = Bun.serve({
  port: PORT,
  hostname: HOST,
  // The heatmap endpoint proxies to an external inference Space that can cold-start
  // (tens of seconds). Bun closes a connection idle past `idleTimeout` (default ~10s),
  // which would 502 that slow request, so raise it to the max. Normal requests are
  // unaffected — it's a ceiling on silence, not a forced wait.
  idleTimeout: 255,
  async fetch(req) {
    const url = new URL(req.url);
    const { pathname } = url;

    if (pathname === "/debug_ingest") return handleDebugIngest(req);
    if (pathname === "/healthz") return json({ ok: true });
    if (pathname.startsWith("/api/")) return proxyApi(req, url);

    return serveStatic(pathname);
  },
});

console.log(`deep-scatter listening on ${server.url.href}`);
