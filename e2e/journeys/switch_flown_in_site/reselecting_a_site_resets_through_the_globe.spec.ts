import { test, expect } from "@playwright/test";
import { LandingInteractionPage } from "../../drivers/landingInteractionPage";
import { backgroundFraction, changedFraction } from "../../utils/screenshotPixels";
import { scaleTimeout } from "../../utils/timeouts";

// A site reliably present in the search list (a well-known observed fall) to switch to.
const SECOND_SITE = "Sikhote-Alin";

// Flying between views dives the camera far enough that most of the frame changes; used
// to confirm the camera really left the first site and the new scene is a different view.
const VIEW_CHANGED_MIN = 0.2;

/**
 * Journey for `switch_flown_in_site`. As a user, when I'm flown into one site and click a
 * different site, I expect the camera to zoom back out to the globe — resetting the fly-in
 * — and then zoom into the newly picked site, rather than cutting straight across between
 * the two surface views.
 *
 * The camera is WebGL we can't select through, so the reset is read from the pixels: the
 * scene clears to near-black space, so the fraction of dark "space" pixels gauges how
 * zoomed-out the camera is — high at the whole-globe view, ≈0 at a deep surface view. A
 * reset *through the globe* therefore shows a clear background spike between the two deep
 * site views; a straight cut never would. Runs against the live docker prod stack.
 */
test.describe("Switch between flown-in sites", () => {
  // Two sequential fly-ins plus the full reset pull-back and re-entry (each camera leg ~1s)
  // run past Playwright's 30s default.
  test.describe.configure({ timeout: scaleTimeout(180_000) });

  test("reselecting a site while flown in resets through the globe", async ({ page }) => {
    const interaction = new LandingInteractionPage(page);
    await interaction.openStableScene();

    // The untouched globe: the whole earth sits in a field of space, so a lot of the frame
    // is dark background. This is the view the reset must visibly return to.
    const globeView = await interaction.captureScene();
    const globeBackground = backgroundFraction(globeView);
    expect(globeBackground, "the globe view should show space around the earth").toBeGreaterThan(
      0.1,
    );

    // Fly into a first site. The camera dives to the surface, so the view now fills with
    // terrain and almost no space shows.
    await interaction.flyToNearestSite();
    const firstSite = await interaction.captureScene();
    const firstSiteBackground = backgroundFraction(firstSite);
    expect(firstSiteBackground, "a deep site view fills the frame with terrain").toBeLessThan(
      globeBackground * 0.6,
    );

    // Now pick a *different* site while still flown in, watching the camera the whole way.
    const { peakBackgroundFraction, settled } =
      await interaction.reselectSiteTrackingZoomOut(SECOND_SITE);
    const settledBackground = backgroundFraction(settled);

    // The camera zoomed back out to (about) the globe between the two sites — the most
    // globe-like frame seen mid-switch shows nearly as much space as the untouched globe,
    // far more than either deep site view. This is the reset: a straight cut from one
    // surface to the other would never surface the globe.
    expect(
      peakBackgroundFraction,
      "the camera should pull back out to the globe between sites",
    ).toBeGreaterThan(globeBackground * 0.6);
    expect(peakBackgroundFraction).toBeGreaterThan(firstSiteBackground + 0.1);

    // …and then it dove back into a deep surface view of the new site (not left at the
    // globe): the settled frame fills with terrain again.
    expect(
      settledBackground,
      "the camera should re-enter a deep view of the new site",
    ).toBeLessThan(globeBackground * 0.6);
    expect(peakBackgroundFraction).toBeGreaterThan(settledBackground + 0.1);

    // The new scene is a genuinely different view from the first site (we flew somewhere
    // else), and the properties panel now names the site we picked.
    expect(changedFraction(firstSite, settled)).toBeGreaterThan(VIEW_CHANGED_MIN);
    await expect(interaction.globe.propertiesTitle).toHaveText(SECOND_SITE, {
      timeout: scaleTimeout(15_000),
    });
  });
});
