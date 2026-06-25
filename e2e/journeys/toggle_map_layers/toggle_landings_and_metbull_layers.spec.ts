import { test, expect } from "@playwright/test";
import { LayerTogglePage } from "../../drivers/layerTogglePage";
import { scaleTimeout } from "../../utils/timeouts";

/**
 * Journey for `toggle_map_layers`. Two marker layers ride on the globe: the NASA
 * landings (white, on by default) and the Meteoritical Bulletin sites (amber, off
 * by default), each fed by its own live `/api/...` round-trip and gated by its own
 * panel checkbox. Runs against the live docker prod stack, so seeing the amber
 * spots appear proves the new metbull pipeline — committed snapshot → service →
 * `/api/metbull-sites` → UI toggle → rendered canvas — is wired end to end, and
 * that each toggle controls only its own layer.
 */
test.describe("Toggle the map layers", () => {
  // Each marker count screenshots the live canvas and runs connected-components
  // over the whole starfield + globe; with two layers toggled several times that
  // adds up well past the 30s default. Give the journey real headroom (scaled for
  // cold docker builds / slower CI CPUs).
  test.describe.configure({ timeout: scaleTimeout(240_000) });

  test("Landings and Met Bull toggles show and hide their own markers", async ({ page }) => {
    const layers = new LayerTogglePage(page);
    await layers.open();

    // Default state: landings visible, metbull hidden. Both sets of data have
    // loaded (the open() waited on both round-trips), so this is a clean parity
    // baseline — the white spots are drawn, the amber ones are not yet.
    expect(await layers.countLandingMarkers()).toBeGreaterThan(0);
    expect(await layers.countMetbullMarkers()).toBe(0);

    // Turn the metbull layer on → its amber spots appear, and the landings (a
    // different colour) are untouched.
    await layers.setMetbull(true);
    await expect(layers.globe.metbullToggle).toBeChecked();
    expect(await layers.countMetbullMarkers()).toBeGreaterThan(0);
    expect(await layers.countLandingMarkers()).toBeGreaterThan(0);

    // Turn it back off → the amber spots vanish.
    await layers.setMetbull(false);
    await expect(layers.globe.metbullToggle).not.toBeChecked();
    expect(await layers.countMetbullMarkers()).toBe(0);

    // The Landings toggle controls the white layer the same way: off hides it.
    await layers.setLandings(false);
    await expect(layers.globe.landingsToggle).not.toBeChecked();
    expect(await layers.countLandingMarkers()).toBe(0);

    // …and on brings it back.
    await layers.setLandings(true);
    await expect(layers.globe.landingsToggle).toBeChecked();
    expect(await layers.countLandingMarkers()).toBeGreaterThan(0);
  });
});
