import { test, expect } from "@playwright/test";
import { LandingInteractionPage } from "../../drivers/landingInteractionPage";
import { backgroundFraction, changedFraction } from "../../utils/screenshotPixels";
import { scaleTimeout } from "../../utils/timeouts";

const NEARBY_FIRST_SITE = "Park Forest";
const NEARBY_SECOND_SITE = "Hamlet";
const FAR_FIRST_SITE = "Park Forest";
const FAR_SECOND_SITE = "Sikhote-Alin";

// Far reselects pull back toward the globe; nearby ones stay near the cone view background.
const FAR_SPIKE_MIN = 0.04;
const NEARBY_SPIKE_MAX = 0.035;
// Nearby Illinois falls frame similarly, so the pixel delta is smaller than a transcontinental hop.
const NEARBY_VIEW_CHANGED_MIN = 0.12;
const FAR_VIEW_CHANGED_MIN = 0.2;

/**
 * Journey for `switch_flown_in_site`. Far-apart sites still reset through the globe; nearby
 * sites pull back only proportionally to their separation.
 */
test.describe("Switch between flown-in sites", () => {
  test.describe.configure({ timeout: scaleTimeout(180_000) });

  test("reselecting a far site while flown in resets through the globe", async ({ page }) => {
    const interaction = new LandingInteractionPage(page);
    await interaction.openStableScene();

    const globeView = await interaction.captureScene();
    const globeBackground = backgroundFraction(globeView);
    expect(globeBackground).toBeGreaterThan(0.1);

    await interaction.flyToSiteByName(FAR_FIRST_SITE);
    const firstSite = await interaction.captureScene();

    const { peakBackgroundFraction, settled, coneBackground } =
      await interaction.reselectSiteTrackingZoomOut(FAR_SECOND_SITE);
    const backgroundSpike = peakBackgroundFraction - coneBackground;

    expect(
      backgroundSpike,
      "a far reselect should pull back toward the globe between sites",
    ).toBeGreaterThan(FAR_SPIKE_MIN);

    expect(changedFraction(firstSite, settled)).toBeGreaterThan(FAR_VIEW_CHANGED_MIN);
    await expect(interaction.globe.propertiesTitle).toHaveText(FAR_SECOND_SITE, {
      timeout: scaleTimeout(15_000),
    });
  });

  test("reselecting a nearby site while flown in skips the full globe reset", async ({
    page,
  }) => {
    const interaction = new LandingInteractionPage(page);
    await interaction.openStableScene();

    await interaction.flyToSiteByName(NEARBY_FIRST_SITE);
    const firstSite = await interaction.captureScene();

    const { peakBackgroundFraction, settled, coneBackground } =
      await interaction.reselectSiteTrackingZoomOut(NEARBY_SECOND_SITE);
    const settledBackground = backgroundFraction(settled);
    const backgroundSpike = peakBackgroundFraction - coneBackground;

    expect(
      backgroundSpike,
      "a nearby reselect should not zoom out to the whole globe",
    ).toBeLessThan(NEARBY_SPIKE_MAX);
    expect(changedFraction(firstSite, settled)).toBeGreaterThan(NEARBY_VIEW_CHANGED_MIN);
    expect(settledBackground - coneBackground).toBeLessThan(NEARBY_SPIKE_MAX);

    await expect(interaction.globe.propertiesTitle).toHaveText(NEARBY_SECOND_SITE, {
      timeout: scaleTimeout(15_000),
    });
  });
});
