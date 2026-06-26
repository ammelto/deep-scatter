import { test, expect } from "@playwright/test";
import { LandingInteractionPage } from "../../drivers/landingInteractionPage";
import { changedFraction } from "../../utils/screenshotPixels";
import { scaleTimeout } from "../../utils/timeouts";

/** Read the integer out of a count badge like " · 1,234" (0 if absent). */
function badgeCount(text: string | null): number {
  const digits = (text ?? "").replace(/[^\d]/g, "");
  return digits ? Number(digits) : 0;
}

/**
 * Journey for `filter_by_strewnfield`. The "known strewnfields" filter restricts the
 * landings layer to the handful of falls that have a mapped strewn field (joined
 * onto the NASA data from the Meteoritical Bulletin scrape snapshot). Runs against
 * the live docker prod stack, so a non-zero strewnfield count here proves the
 * whole pipeline — snapshot → service join → API → UI — is wired end to end.
 */
test.describe("Filter landings by strewn field", () => {
  test("the filter narrows the points to mapped strewn-field falls", async ({ page }) => {
    const interaction = new LandingInteractionPage(page);
    await interaction.openStableScene();

    // The strewnfield subset is a small fraction of all landings — proof the
    // join surfaced data without swallowing the whole dataset.
    const total = badgeCount(await interaction.globe.siteTotalCount.textContent());
    await expect(interaction.globe.strewnfieldCount).toBeVisible({
      timeout: scaleTimeout(15_000),
    });
    const strewn = badgeCount(await interaction.globe.strewnfieldCount.textContent());
    expect(strewn).toBeGreaterThan(0);
    expect(strewn).toBeLessThan(total);

    // Turning the filter on drops ~every marker but the strewn-field ones, which
    // changes a large share of the canvas — a robust signal the layer re-subset.
    const before = await interaction.captureScene();
    await interaction.setStrewnfieldFilter(true);
    await expect(interaction.globe.strewnfieldFilter).toBeChecked();
    const after = await interaction.captureScene();

    expect(changedFraction(before, after)).toBeGreaterThan(0.02);
  });
});
