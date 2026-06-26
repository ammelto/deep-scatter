import { test, expect } from "@playwright/test";
import { LandingInteractionPage } from "../../drivers/landingInteractionPage";
import { mapLegibility } from "../../utils/a11yContrast";
import { scaleTimeout } from "../../utils/timeouts";

// A well-known observed fall (parquet cone, recoverable) the search list finds by name,
// so the field view has a real heatmap to look over.
const SITE = "Allende";

// Must match `FIELD_TILE_ZOOM` in src/scene/camera/fieldFraming.ts — the legibility floor: the
// minimum slippy zoom the top-down field view reaches (its actual settle zoom is computed from
// the framed field and is usually deeper). `waitForTile` is a `>=` check, so this is a floor.
const FIELD_TILE_ZOOM = 8;

// The field view uses the dark Stadia basemap under the warm overlay. The direct test of
// "is the overlay translucent enough to read the map" is the WCAG contrast ratio between
// the scene's dark and light extremes: a readable map keeps real variation (streets/labels
// + faint heatmap), while an overlay cranked toward opaque collapses toward a flat wash.
// Conservative floor; tune against a real-stack capture once measured.
const MIN_CONTRAST_RATIO = 1.4;

/**
 * Journey for `read_map_under_heatmap`. As a visitor in the predicted-strewn-field view, I
 * want to read the streets and points of interest on the map beneath the heatmap — the
 * overlay must sit at a low enough opacity that the basemap stays legible. Runs against the
 * live docker prod stack with tiles **on**, so it exercises the real street basemap
 * (browser → Bun proxy → FastAPI → Stadia → back) and the real composited canvas.
 *
 * The streets and the heatmap are WebGL canvas pixels, invisible to DOM a11y tools, so the
 * contrast check applies the **WCAG 2.x contrast standard directly to the rendered map**
 * (`utils/a11yContrast`): linearise sRGB → relative luminance → dark↔light contrast ratio.
 *
 * Needs `STADIA_KEY` on the service for the dark street basemap; skipped without it (the
 * default secret-free suite stays green).
 */
test.describe("Read the map under the heatmap", () => {
  test.describe.configure({ timeout: scaleTimeout(240_000) });
  test.skip(!process.env.STADIA_KEY, "needs STADIA_KEY for the street/POI basemap tiles");

  test("streets stay legible beneath the predicted-field overlay", async ({ page }) => {
    const interaction = new LandingInteractionPage(page);
    await interaction.openSceneWithTiles();

    // Fly into the site (cone step + heatmap ready), then advance to the top-down field
    // view, which frames the full predicted field and streams in the dark basemap tiles.
    await interaction.flyToSiteByName(SITE);
    const fieldTile = interaction.globe.waitForTile(FIELD_TILE_ZOOM);
    await interaction.advanceToField();

    // The basemap actually reached the view (full-stack tile round-trip)…
    await fieldTile;
    // …and we're looking over the predicted heatmap (the mode under test).
    await expect(interaction.globe.heatmapStatus).toHaveText(/heatmap shown/i, {
      timeout: scaleTimeout(15_000),
    });

    // The map stays readable under the overlay: the scene keeps real luminance variation
    // (dark basemap features + heatmap), not a single flat wash.
    const legibility = mapLegibility(await interaction.captureScene());
    expect(legibility.sampled).toBeGreaterThan(0);
    expect(legibility.contrastRatio).toBeGreaterThan(MIN_CONTRAST_RATIO);
  });
});
