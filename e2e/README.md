# `e2e/` — Deep Scatter testing suite

The bones of Deep Scatter's testing strategy, modeled on the journey-oriented oracle
suite (`the-drug-app/oracle`) and adapted to a browser web app. Tests are organized
around **user journeys** — what a person does and what the app should do back — not
around implementation directories.

## Philosophy

- **Journey-oriented.** Each journey is a product behavior a user understands. It
  lives in one folder under `journeys/` and owns a `_JOURNEY.md` contract: user
  story, journey flow, test entry points, fixtures/goldens, sad paths, and related
  invariants. Name specs from the user's perspective
  (`load_globe_and_render_landings.spec.ts`), never the test phase.
- **Live-parity, not mocks.** Specs run against the **local docker prod stack**
  (`docker compose --profile prod up --build web` → `http://localhost:3000`), which
  mirrors the Railway topology exactly: Bun serves the built SPA and proxies `/api`
  to the private FastAPI `service`, backed by Postgres + MinIO. A green run is real
  parity with production, and it's exactly what CI spins up. (Oracle's "live parity"
  meant launching the real packaged Electron app; for a web app the real artifact is
  the docker stack.)
- **Invariants vs journeys.** `invariants/` holds cross-cutting guardrails that
  protect journeys but aren't user scenarios themselves (e.g. the backend parser and
  cache-pipeline tests under `invariants/py/`).
- **Goldens for stable contracts.** External/serialized shapes are pinned with
  canonical JSON goldens under `fixtures/`; regenerate intentionally with
  `E2E_UPDATE_GOLDENS=1`.

## Layout

```
e2e/
  playwright.config.ts   # webServer = docker prod stack; baseURL; chromium
  tsconfig.json
  journeys/<name>/        # one folder per user journey
    _JOURNEY.md           # the contract
    <user_action>.spec.ts
  invariants/            # cross-cutting guardrails (not journeys)
    py/                  # backend pytest suite (parser + cache pipeline)
  fixtures/              # golden files + the goldens helper
  drivers/               # page objects / scenario builders (selectors + waits)
  utils/                 # paths, timeout scaling
```

## Running

```bash
# Browser journeys (auto-starts the docker prod stack, waits for :3000)
bun run test:e2e

# Against a deployed origin instead of the local stack
E2E_BASE_URL=https://<preview>.up.railway.app bun run test:e2e

# Backend invariants (FastAPI app via in-memory SQLite + fake S3)
bun run test:py
```

First run requires the Playwright browser binary:

```bash
bunx playwright install --with-deps chromium
```

## Notes

- **Stadia secret:** dark-basemap tile journeys need `STADIA_KEY` in the environment; the
  landings/globe journeys do not, so the default suite is green without secrets.
- **Timeouts:** set `E2E_TIMEOUT_SCALE=1.5` (or higher) to inflate waits on a cold
  docker build or slow upstream NASA fetch without editing specs (`utils/timeouts.ts`).
- **Self-healing:** `loop-until-green` (`.claude/skills/`) drives lint + this suite to
  green by fixing product code — never by editing tests or suppressing lint.
