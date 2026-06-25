import { test, expect } from "@playwright/test";
import { SourceFilterPage } from "../../drivers/sourceFilterPage";
import { scaleTimeout } from "../../utils/timeouts";

/**
 * Journey for `filter_map_by_source`. Two marker layers ride on the globe at once:
 * the NASA landings (white) and the Meteoritical Bulletin observed falls (amber),
 * each fed by its own live `/api/...` round-trip. The "NASA" / "Met Bull" source
 * chips narrow the table *and* the globe to one dataset. Runs against the live
 * docker prod stack, so seeing the amber spots appear proves the metbull pipeline —
 * committed snapshot → service → `/api/metbull-sites` → UI → rendered canvas — is
 * wired end to end, and that each source chip gates only its own layer.
 */
test.describe("Filter the map by source", () => {
  // Each marker count screenshots the live canvas and runs connected-components
  // over the whole starfield + globe; with the source chips toggled several times
  // that adds up well past the 30s default. Give the journey real headroom (scaled
  // for cold docker builds / slower CI CPUs).
  test.describe.configure({ timeout: scaleTimeout(240_000) });

  test("the NASA and Met Bull source chips show only their own markers", async ({ page }) => {
    const sources = new SourceFilterPage(page);
    await sources.open();

    // Default state: no source chip selected → all sources draw. Both datasets have
    // loaded (open() waited on both round-trips), so the white *and* amber spots are
    // on the globe together — the clean "show everything" baseline.
    expect(await sources.countLandingMarkers()).toBeGreaterThan(0);
    expect(await sources.countMetbullMarkers()).toBeGreaterThan(0);

    // Select "NASA" → only the NASA landings remain; the amber metbull spots drop.
    await sources.setNasaFilter(true);
    await expect(sources.globe.nasaFilter).toBeChecked();
    expect(await sources.countLandingMarkers()).toBeGreaterThan(0);
    expect(await sources.countMetbullMarkers()).toBe(0);

    // Switch to "Met Bull" only → the white landings drop and the amber spots return.
    await sources.setNasaFilter(false);
    await sources.setMetbullFilter(true);
    await expect(sources.globe.metbullFilter).toBeChecked();
    expect(await sources.countLandingMarkers()).toBe(0);
    expect(await sources.countMetbullMarkers()).toBeGreaterThan(0);

    // Clear the source filter → both layers come back.
    await sources.setMetbullFilter(false);
    await expect(sources.globe.metbullFilter).not.toBeChecked();
    expect(await sources.countLandingMarkers()).toBeGreaterThan(0);
    expect(await sources.countMetbullMarkers()).toBeGreaterThan(0);
  });
});
