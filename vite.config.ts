import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { clearDebugEvents, listDebugEvents, recordDebugEvent } from "./src/server/debugIngest.ts";

/**
 * Exposes `/debug_ingest` on the Vite dev server, mirroring the production
 * server.ts route so agentic debugging works identically in dev. Uses the same
 * shared core so behaviour can't drift between the two transports.
 */
function debugIngest(): Plugin {
  return {
    name: "debug-ingest",
    configureServer(server) {
      server.middlewares.use("/debug_ingest", (req, res) => {
        const send = (status: number, data: unknown) => {
          res.statusCode = status;
          res.setHeader("content-type", "application/json");
          res.setHeader("cache-control", "no-store");
          res.end(JSON.stringify(data));
        };

        if (req.method === "GET") {
          const limit = Number(new URL(req.url ?? "/", "http://x").searchParams.get("limit") ?? 50);
          send(200, { events: listDebugEvents(limit) });
          return;
        }

        if (req.method === "DELETE") {
          send(200, { ok: true, cleared: clearDebugEvents() });
          return;
        }

        if (req.method === "POST") {
          let raw = "";
          req.on("data", (chunk: Buffer) => {
            raw += chunk.toString();
          });
          req.on("end", () => {
            let payload: unknown = raw;
            try {
              payload = JSON.parse(raw);
            } catch {
              /* keep raw text */
            }
            const event = recordDebugEvent(payload, {
              source: req.headers["x-debug-source"] as string | undefined,
              level: req.headers["x-debug-level"] as string | undefined,
            });
            send(201, { ok: true, id: event.id });
          });
          return;
        }

        send(405, { error: "Method Not Allowed" });
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(() => {
  return {
    plugins: [react(), debugIngest()],
    server: {
      host: true, // bind 0.0.0.0 so the container port is reachable
      port: 5173,
      // Bind-mounted source on Docker/macOS doesn't emit native fs events.
      watch: { usePolling: true, interval: 100 },
      // Proxy the landings API to the Python service so the browser talks to the
      // frontend origin (no CORS, no hardcoded port). Override the target with
      // the DEEP_SCATTER_BACKEND_URL env var.
      proxy: {
        "/api": {
          target: process.env.DEEP_SCATTER_BACKEND_URL ?? "http://localhost:8000",
          changeOrigin: true,
        },
      },
    },
  };
});
