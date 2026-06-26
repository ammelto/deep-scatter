import { test, expect } from "@playwright/test";
import { LandingInteractionPage } from "../../drivers/landingInteractionPage";
import type { HeatmapCell, HeatmapResponse } from "../../drivers/globePage";
import { scaleTimeout } from "../../utils/timeouts";

// A recoverable observed fall, findable by name in the search list — the same well-known site
// the sibling spec leads with. Its geometry (the recovery verdict) is the live round-trip; only
// the slow, externally-hosted heatmap prediction is stubbed (see below).
const SITE = "Sikhote-Alin";

// The loading shader drifts ~112 blobs over the field every frame. With the camera settled, a
// frozen overlay barely changes between frames while a playing one moves a clear chunk of the
// canvas — so we ask for motion well above the suite's stillness floor
// (SETTLE_MAX_CHANGED_FRACTION = 0.01) rather than a hair above it.
const ANIMATION_MIN_CHANGE = 0.02;

// Let the field-view camera ease (FLY_DURATION ≈ 1.1s) fully finish before measuring, so the
// only motion left in frame is the overlay's own animation — not the fly-in.
const CAMERA_SETTLE_MS = 4_000;
const MOTION_FRAMES = 5;
const MOTION_GAP_MS = 800;

// The inference grid (model/inference/training/config.py): 48×48 cells over a 120 km field.
const HEATMAP_GRID = 48;
const HEATMAP_CELL_M = 2_500;
const PEAK_SIGMA_M = 8_000; // width of the synthetic probability bump

/**
 * A valid, peaked predicted-heatmap payload: a Gaussian bump centred on the impact point,
 * normalised to a peak of 1, emitted as the sparse `[e_m, n_m, prob]` cells the overlay bakes.
 * Stands in for the live inference result so the `loading → ready` transition is deterministic.
 */
function syntheticHeatmap(): HeatmapResponse {
  const half = (HEATMAP_GRID - 1) / 2;
  const cells: HeatmapCell[] = [];
  let peak: HeatmapCell | null = null;
  for (let row = 0; row < HEATMAP_GRID; row++) {
    for (let col = 0; col < HEATMAP_GRID; col++) {
      const eastM = (col - half) * HEATMAP_CELL_M;
      const northM = (row - half) * HEATMAP_CELL_M;
      const prob = Math.exp(
        -(eastM * eastM + northM * northM) / (2 * PEAK_SIGMA_M * PEAK_SIGMA_M),
      );
      if (prob < 0.05) continue; // keep it sparse, like the real field
      const cell: HeatmapCell = [eastM, northM, prob];
      cells.push(cell);
      if (!peak || prob > peak[2]) peak = cell;
    }
  }
  return { grid: HEATMAP_GRID, cell_m: HEATMAP_CELL_M, cells, peak };
}

/**
 * Journey for `see_predicted_strewnfield_heatmap`, loading-state slice. The predicted-heatmap
 * overlay doubles as its own loading indicator: while the field hasn't settled yet it paints an
 * *animated* procedural "heat blob" field over the exact patch of ground the result will land
 * on (see `StrewnHeatmap`). This proves that indicator actually animates in the field view for
 * the whole pre-settle window — crucially including after the prediction returns
 * (`status: "ready"`) but while the basemap under the overlay is still streaming in — rather
 * than freezing partway through the load.
 *
 * Runs against the live docker prod stack (real SPA, proxy, geometry round-trip, WebGL canvas,
 * and the actual shader). Two external/slow inputs are pinned so the *client-side* animation is
 * the only variable: the basemap-patch tiles are held back (so the overlay stays in its loading
 * look and never settles mid-measurement), and the heatmap prediction is served from a fixed
 * payload (its contents don't drive the procedural loading animation). The overlay is a WebGL
 * mesh Playwright can't select through, so the signal is the live canvas itself: with the camera
 * settled, it must keep changing frame-to-frame — a frozen shader would leave it still.
 */
test.describe("See the predicted strewn-field heatmap — loading animation", () => {
  // A live fly-in (scene → geometry round-trip → camera settle) plus the held-tile animation
  // measurement runs past Playwright's 30s default.
  test.describe.configure({ timeout: scaleTimeout(120_000) });

  test("the predicting overlay keeps animating in the field view until it settles", async ({
    page,
  }) => {
    const interaction = new LandingInteractionPage(page);

    // Pin the two external/slow inputs: stub the prediction so it reaches "ready"
    // deterministically, and hold the basemap tiles so the overlay stays in its animated
    // loading look (it only settles once the map under it is in).
    await interaction.stubSiteHeatmap(syntheticHeatmap());
    await interaction.stallSceneTiles();
    await interaction.openSceneWithTiles();

    // Fly into the site; the (stubbed) heatmap arrives — status → ready — while the held tiles
    // keep the overlay from settling.
    const { geometry, heatmap } = await interaction.flyToSiteByName(SITE, {
      skipCanvasSettle: true,
    });
    expect(geometry.recoverable, `${SITE} should be recoverable`).toBe(true);
    expect(heatmap.cells.length, `${SITE} heatmap should have cells`).toBeGreaterThan(0);

    // The overlay's loading animation lives in the top-down field view. Switch to it without
    // waiting for stillness — a correct overlay is *supposed* to keep moving here.
    await interaction.toggleToFieldViewWithoutSettling();

    // With the camera settled and the tiles still held, the only thing that can move the canvas
    // is the loading shader. It must — a frozen shader (the regression) leaves the canvas still
    // even though the loading look is plainly on screen.
    const motion = await interaction.measureCanvasMotion(
      CAMERA_SETTLE_MS,
      MOTION_FRAMES,
      MOTION_GAP_MS,
    );
    expect(
      motion,
      "the predicting heatmap overlay should animate in the field view, not freeze mid-load",
    ).toBeGreaterThan(ANIMATION_MIN_CHANGE);
  });
});
