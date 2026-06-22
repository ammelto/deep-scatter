import { test, expect } from "@playwright/test";
import { GlobePage } from "../../drivers/globePage";
import { assertGolden, canonicalize } from "../../fixtures/goldens";
import { scaleTimeout } from "../../utils/timeouts";

/**
 * Seed journey for `view_globe_and_landings`. Runs against the live docker prod
 * stack (see playwright.config.ts) — this is the template every future journey
 * follows: drive the app through a driver, assert user-visible outcomes, and pin
 * any external contract with a golden.
 */
test.describe("View the globe and meteorite landings", () => {
  test("visitor loads the app and sees the globe with landings", async ({ page }) => {
    const globe = new GlobePage(page);

    // The /api/landings round-trip is the end-to-end signal; start listening
    // before navigation so we don't miss an early response.
    const landingsCountPromise = globe.waitForLandings();
    await globe.goto();

    // UI overlay mounted.
    await expect(globe.title).toHaveText("Paradigm");

    // R3F scene mounted.
    await expect(globe.canvas).toBeVisible();

    // Live full-stack data arrived (browser → Bun proxy → FastAPI → NASA).
    const count = await landingsCountPromise;
    expect(count).toBeGreaterThan(0);

    // The count surfaces in the UI next to the Landings toggle.
    await expect(globe.landingsCount).toBeVisible({ timeout: scaleTimeout(15_000) });
  });

  test("the landings API returns objects in the expected shape", async ({ request }) => {
    // Same contract the frontend's Landing type depends on, pinned via golden.
    const res = await request.get("/api/landings");
    expect(res.ok()).toBeTruthy();

    const body = (await res.json()) as { count: number; landings: Record<string, unknown>[] };
    expect(body.landings.length).toBeGreaterThan(0);

    const firstLanding = body.landings[0];
    expect(firstLanding).toBeDefined();
    assertGolden(
      "landings_shape.golden.json",
      canonicalize({ keys: Object.keys(firstLanding ?? {}) }),
    );
  });
});
