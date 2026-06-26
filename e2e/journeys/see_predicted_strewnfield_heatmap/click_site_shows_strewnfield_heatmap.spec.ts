import { test, expect } from "@playwright/test";
import { LandingInteractionPage } from "../../drivers/landingInteractionPage";
import type { HeatmapResponse } from "../../drivers/globePage";
import { changedFraction } from "../../utils/screenshotPixels";
import { scaleTimeout } from "../../utils/timeouts";

// Recoverable sites that should each yield a heatmap (not the "too small" warning), all
// findable by name in the search list. The first three are well-known observed falls the
// Space has parquet cones for; "Lushton" is an old 'Found' meteorite with no parquet cone,
// covering the synthesized wide-cone path (we still predict — just broadly — when little
// is known about a historical find).
const RECOVERABLE_SITES = ["Sikhote-Alin", "Allende", "Jilin", "Lushton"] as const;

// Flying into a site dives the camera from the globe to the surface (or from one
// site to another), so most of the frame changes — a robust signal the scene actually
// re-rendered around the picked site and its overlay.
const SCENE_RENDERED_MIN_CHANGE = 0.2;

/**
 * Validate the predicted heatmap is a real probability field over ground areas: present,
 * non-empty, peaked, and concentrated (the peak beats a uniform-over-the-grid baseline,
 * i.e. the model actually points somewhere). Returns nothing; asserts in place.
 */
function expectProbabilityHeatmap(heatmap: HeatmapResponse, name: string): void {
  expect(heatmap.cells.length, `${name} heatmap should have cells`).toBeGreaterThan(0);
  expect(heatmap.grid).toBeGreaterThan(0);

  const peak = heatmap.peak;
  expect(peak, `${name} heatmap should report a peak cell`).toBeTruthy();
  if (!peak) return;
  const peakProb = peak[2];
  expect(peakProb).toBeGreaterThan(0);
  expect(peakProb).toBeLessThanOrEqual(1);

  // The peak is the most-likely cell, and it is meaningfully above a flat field — the
  // heatmap localises where meteorites might appear rather than smearing uniformly.
  const maxCellProb = heatmap.cells.reduce((max, cell) => Math.max(max, cell[2]), 0);
  expect(peakProb).toBeGreaterThanOrEqual(maxCellProb - 1e-6);
  expect(peakProb).toBeGreaterThan(1 / (heatmap.grid * heatmap.grid));

  // Probabilities are valid (each in (0, 1]).
  for (const [, , prob] of heatmap.cells) {
    expect(prob).toBeGreaterThan(0);
    expect(prob).toBeLessThanOrEqual(1);
  }
}

/**
 * Journey for `see_predicted_strewnfield_heatmap`. As a user, when I click a site I want
 * to see the heatmap of where meteorites are likely to have fallen. Runs against the live
 * docker prod stack, so a populated heatmap here proves the whole chain — pick → scene →
 * `/api/site-geometry` → FastAPI → the inference Space → back → rendered overlay — is
 * wired end to end. The heatmap is a WebGL overlay we can't select through, so the
 * end-to-end heatmap signal is the live `/api/site-geometry` payload that drives it,
 * paired with the properties panel and a canvas re-render proving the UI responded.
 */
test.describe("See the predicted strewn-field heatmap", () => {
  // Three sequential live fly-ins (each: scene → geometry + the slower heatmap round-trip
  // through the inference Space, which can cold-start → camera settle) run well past
  // Playwright's 30s default.
  test.describe.configure({ timeout: scaleTimeout(300_000) });

  test("clicking a recoverable site shows its fall-probability heatmap", async ({ page }) => {
    const interaction = new LandingInteractionPage(page);
    await interaction.openStableScene();

    // The untouched globe, before any site is picked — the baseline a flown-in scene must
    // visibly differ from.
    const globalView = await interaction.captureScene();
    let maxSceneChange = 0;

    for (const site of RECOVERABLE_SITES) {
      // Pick the site by name (same path as clicking its disc) and capture both live
      // round-trips: the fast geometry and the separately-fetched predicted heatmap.
      const { geometry, heatmap } = await interaction.flyToSiteByName(site);

      // The user sees they landed on the site they picked…
      await expect(interaction.globe.propertiesPanel).toBeVisible({
        timeout: scaleTimeout(15_000),
      });
      await expect(interaction.globe.propertiesTitle).toHaveText(site);
      // …it's a hunt-worthy site, so the "too small to recover" warning stays away…
      await expect(interaction.globe.recoverabilityWarning).toBeHidden();
      // …the geometry response is the fast one (recoverable, no heatmap inline)…
      expect(geometry.recoverable, `${site} should be recoverable`).toBe(true);

      // …the predicted heatmap is a real probability field localised around the site…
      expectProbabilityHeatmap(heatmap, site);

      // …and the panel confirms the heatmap was painted onto the globe for this site,
      // not stuck loading or unavailable (the user-visible "I see the heatmap" signal).
      await expect(interaction.globe.heatmapStatus).toHaveText(/heatmap shown/i, {
        timeout: scaleTimeout(15_000),
      });

      const after = await interaction.captureScene();
      maxSceneChange = Math.max(maxSceneChange, changedFraction(globalView, after));
    }

    // Picking a site flew the camera off the globe into a rendered site scene — most of
    // the frame differs from the untouched globe (checked against the baseline rather than
    // frame-to-frame, so it can't be fooled by two similar deep views).
    expect(maxSceneChange).toBeGreaterThan(SCENE_RENDERED_MIN_CHANGE);
  });
});
