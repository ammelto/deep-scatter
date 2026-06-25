import { test, expect } from "@playwright/test";
import { LandingInteractionPage } from "../../drivers/landingInteractionPage";
import { mapLegibility } from "../../utils/a11yContrast";
import { scaleTimeout } from "../../utils/timeouts";

// A well-known observed fall (parquet cone, recoverable) the search list finds by name,
// so the field view has a real heatmap to look over.
const SITE = "Allende";

// The field view comes in to ~street level; require a tile at least this deep so we know
// the street/POI basemap — not just coarse globe tiles — reached the view.
const STREET_TILE_ZOOM = 12;

// The field view uses the light, high-contrast basemap (dark streets/labels on a light base).
// The direct, monotone test of "is the overlay translucent enough to read the map" is how
// much of the basemap still reads as *light* — i.e. the warm overlay hasn't painted/saturated
// it over: an overlay cranked toward opaque would darken/saturate the scene and collapse this.
// Conservative floor; tighten against a real-stack capture once measured.
const MIN_LIGHT_FRACTION = 0.5;
// And the scene must still carry real luminance variation (streets + faint heatmap), not a
// single flat wash — a blank/uniform crop tends toward a 1:1 ratio (measured ~1.9).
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
    // view, which zooms to street level and streams in the dark street/POI basemap.
    await interaction.flyToSiteByName(SITE);
    const streetTile = interaction.globe.waitForTile(STREET_TILE_ZOOM);
    await interaction.advanceToField();

    // The street/POI basemap actually reached the view (full-stack tile round-trip)…
    await streetTile;
    // …and we're looking over the predicted heatmap (the mode under test).
    await expect(interaction.globe.heatmapStatus).toHaveText(/heatmap shown/i, {
      timeout: scaleTimeout(15_000),
    });

    // The map stays readable under the overlay: most of the light basemap still shows through
    // (the overlay is translucent, not painted over), while the scene keeps real luminance
    // variation (dark streets/labels + heatmap), not a flat wash.
    const legibility = mapLegibility(await interaction.captureScene());
    expect(legibility.sampled).toBeGreaterThan(0);
    expect(legibility.lightFraction).toBeGreaterThan(MIN_LIGHT_FRACTION);
    expect(legibility.contrastRatio).toBeGreaterThan(MIN_CONTRAST_RATIO);
  });
});
