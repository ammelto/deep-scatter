# Deep Scatter

A 3D Earth visualizer built on a React Three Fiber scene, with a
[miniplex](https://github.com/hmans/miniplex) entity-component-system driving the
scene and [jotai](https://jotai.org) atoms bridging the HTML UI to the simulation.

The globe is rendered with [`three-globe`](https://github.com/vasturiano/three-globe)
(the `ThreeGlobe` object underneath [globe.gl](https://github.com/vasturiano/globe.gl)),
dropped straight into the R3F scene graph as a `<primitive>`. This keeps the root
scene fully ours — we own the camera, lights, controls, ECS entities, and any Drei
`<Html>` overlays we add later.

## Stack

| Concern     | Tool                              |
| ----------- | --------------------------------- |
| Build / dev | Vite + Bun                        |
| Rendering   | three + @react-three/fiber + drei |
| Globe       | three-globe                       |
| ECS         | miniplex + miniplex-react         |
| UI state    | jotai (shared vanilla store)      |

## Scripts

```bash
bun install        # install dependencies
bun run dev        # start the dev server
bun run build      # typecheck + production build
bun run typecheck  # types only
bun run preview    # preview the production build
```

## How it fits together

```
HTML UI (jotai atoms)
        │  store.set(atom, …)
        ▼
shared jotai store  ──────────────┐
        │  store.get(atom, …)     │ (same instance)
        ▼                         │
globeConfigSystem  ──►  entity components (spin.speed, …)
        │                         ▲
        ▼                         │
rotationSystem  ──►  three-globe object transform
```

> See [ARCHITECTURE.md](./ARCHITECTURE.md) for the ECS design (entities as ids,
> per-component stores, composition-driven systems) and why we hand-rolled it
> instead of adopting an ECS library.

- **`src/ecs/core/`** — the generic ECS runtime engine, kept separate from the
  app's own content. `world.ts` is the `World` (entity-id allocation, the
  component-store registry, and the `query`/`view` composition queries);
  `entity.ts` the `Entity` id type; `component.ts` the `ComponentStore`;
  `scheduler.ts` a tiny ordered system scheduler (`registerSystem`,
  `runSystems`). Everything below imports the engine from here.
- **`src/ecs/entities/`** — composition "prefabs" for this app (e.g. `spawnGlobe`).
- **`src/ecs/components/`** — one data-only component per file, each a
  `ComponentStore`.
- **`src/ecs/systems/`** — this app's individual systems. `globeConfigSystem`
  pulls UI state out of jotai into components; `rotationSystem` consumes that and
  spins the globe.
- **`src/state/`** — the shared jotai `store` and the UI-facing `atoms`.
- **`src/scene/`** — the R3F `Scene`, the `Globe` primitive + entity registration,
  and `SystemsRunner` (the per-frame heartbeat inside the Canvas).
- **`src/ui/ControlsPanel.tsx`** — the HTML overlay that edits atoms.

## Docker

Everything runs through `docker compose`. Two targets share one multi-stage
`Dockerfile`:

```bash
# Dev — hot-reloading Vite, working tree bind-mounted in (edits reload live)
docker compose up dev                       # → http://localhost:5173

# Production — static build served by Bun (server.ts)
docker compose --profile prod up --build web   # → http://localhost:3000
```

The dev service mounts your source over `/app` but keeps the image's
linux-built `node_modules` (via an anonymous volume), and Vite uses filesystem
polling so file changes are picked up inside the container.

The production stage builds the SPA, then serves `dist/` with a dependency-free
Bun server (`server.ts`) that also exposes the debug route. It ships a
`HEALTHCHECK` hitting `/healthz`.

## `/debug_ingest`

A first-class route reserved for future agentic debugging, exposed identically
in **both** dev (a Vite middleware) and prod (the Bun server) so behaviour never
drifts. Docker is strict about entrypoints, so this is wired in deliberately
rather than discovered later. Shared logic lives in `src/server/debugIngest.ts`
(a bounded in-memory ring buffer that also logs to stdout / container logs).

```bash
# push a debug event
curl -X POST localhost:3000/debug_ingest \
  -H 'content-type: application/json' \
  -H 'x-debug-source: my-agent' \
  -d '{"msg":"something happened"}'

# read recent events
curl 'localhost:3000/debug_ingest?limit=20'

# clear the buffer
curl -X DELETE localhost:3000/debug_ingest
```

`GET /healthz` returns `{ "ok": true }` for liveness checks.

## Adding a tunable

1. Add an atom in `src/state/atoms.ts`.
2. Read it in a system and apply it to the matching entities.
3. Bind a control to it in `src/ui/ControlsPanel.tsx`.

Nothing in the UI ever touches the scene directly — it only writes atoms, and
systems do the rest.
