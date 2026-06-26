import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright config for Deep Scatter's end-to-end journeys.
 *
 * Live target — the "live-parity" idea, adapted from oracle to a web app: we do
 * NOT test a mocked or dev-only build. We drive the **local docker prod stack**,
 * which mirrors the Railway topology exactly: Bun serves the built SPA on :3000
 * and reverse-proxies `/api` to the private `service` (FastAPI), itself backed by
 * Postgres + MinIO. Same artifact shape as prod, so a green run here is real
 * parity. This is also what CI spins up.
 *
 *   bun run test:e2e        # auto-starts the stack via `webServer` below
 *
 * Targeting a deployed origin instead: set E2E_BASE_URL (e.g. a Railway preview).
 * That suppresses the local `webServer` so we test the remote as-is.
 *
 * Stadia caveat: dark-basemap tile journeys need STADIA_KEY in the environment; the
 * landings/globe journeys do not, so the default suite is green without secrets.
 */

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

// Only manage the local stack when we're not pointed at an external origin.
const usesLocalStack = !process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "./journeys",
  testMatch: "**/*.spec.ts",

  // Fail fast on a stray `test.only` left in a committed spec.
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [["html", { open: "never" }], ["list"]],

  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },

  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: {
          args: [
            "--headless=new",
            "--use-angle=metal",
            "--ignore-gpu-blocklist",
            "--enable-gpu",
            "--enable-zero-copy",
          ],
        },
      },
    },
    // Future: a dedicated `deployed` project pinned to a Railway preview URL.
    // For now any external target is reached by setting E2E_BASE_URL, which the
    // chromium project above already honors.
  ],

  // Bring up the prod-parity stack and wait for the Bun server to answer. The
  // first run builds images (slow); subsequent runs reuse them. On a dev machine
  // we reuse an already-running stack; CI always starts clean.
  webServer: usesLocalStack
    ? {
        command: "docker compose --profile prod up --build web",
        url: BASE_URL,
        reuseExistingServer: !process.env.CI,
        timeout: 300_000,
        // docker compose inherits the shell env, so STADIA_KEY (if set) flows
        // through to the `service` container for tile journeys.
      }
    : undefined,
});
