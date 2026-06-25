import { test, expect } from "@playwright/test";
import { LandingInteractionPage } from "../../drivers/landingInteractionPage";
import { scaleTimeout } from "../../utils/timeouts";

/**
 * Journey: a visitor hovers and clicks landing sites at every zoom level.
 *
 * Runs against the live docker prod stack (see playwright.config.ts) and drives
 * the *real* WebGL canvas — there is no scene bridge; the driver screenshots the
 * canvas and reasons about pixels to find where things rendered.
 *
 * Invariant under test: the site indicator and the cursor stay in sync. A landing's
 * pickable area must track its *drawn* marker, which shrinks with zoom — so a cursor
 * hovered just *clear* of the visible marker selects nothing, while the marker itself
 * stays pickable. The probe checks both. This once regressed (a fixed world-size pick
 * disc dwarfed the pinpoint marker when flown in, so a far-off cursor still selected
 * the site); the first test guards against that desync at every zoom level *and* at
 * every step of the scripted fly-in camera scene (zoom → tilt), where the marker is a
 * pinpoint and the pick area is most prone to drifting from it.
 */
// When a hover registers, the indicator marks the site you're pointing at, so it
// must sit within a marker's reach of the cursor. The probe hovers ~26px clear of
// the visible marker; drift beyond this means a site was selected from far off its
// marker — the visible desync.
const MAX_DRIFT_PX = 8;
// Wheel steps for the mid zoom level (still well short of the surface).
const MID_ZOOM_STEPS = 15;

test.describe("Hover and click landing sites across zoom levels", () => {
  // Each measurement waits on the slow hover round-trip; the deep level also flies
  // the camera in. Well past Playwright's 30s default; scaled for a cold stack.
  test.describe.configure({ timeout: scaleTimeout(180_000) });

  test("the site indicator stays under the cursor at every zoom level", async ({ page }) => {
    const globe = new LandingInteractionPage(page);
    await globe.openStableScene();

    // Default and mid zoom: probe just clear of a visible marker. The pick area ≈
    // the visible marker, so hovering clear of it selects nothing.
    const shallowLevels = [
      { name: "default", reach: () => Promise.resolve() },
      { name: "mid-zoom", reach: () => globe.zoomIn(MID_ZOOM_STEPS) },
    ];
    for (const level of shallowLevels) {
      await level.reach();
      const sample = await globe.measureDrift();
      expect(sample.drift, driftMessage(level.name, sample)).toBeLessThanOrEqual(MAX_DRIFT_PX);
    }

    // Surface: fly into a site, then walk the scripted camera through every step. At
    // each settled step the marker is a pinpoint, where the pick area is most prone to
    // drifting from it — so assert the node is still clickable *on* its marker while a
    // cursor clear of it selects nothing. Probe the oblique cone step, then advance to
    // the top-down field step and re-probe: a node clickable when flown in must stay
    // clickable through the transition.
    await globe.flyToNearestSite();

    const coneStep = await globe.measureDriftAtCenteredSite("cone");
    expect(coneStep.drift, driftMessage("surface · cone step", coneStep)).toBeLessThanOrEqual(
      MAX_DRIFT_PX,
    );

    await globe.advanceToField();
    const fieldStep = await globe.measureDriftAtCenteredSite("field");
    expect(fieldStep.drift, driftMessage("surface · field step", fieldStep)).toBeLessThanOrEqual(
      MAX_DRIFT_PX,
    );
  });

  test("clicking a landing flies the camera in to frame the site", async ({ page }) => {
    const globe = new LandingInteractionPage(page);
    await globe.openStableScene();

    // A real fly-to dives the camera to the surface, so most of the frame changes.
    const changed = await globe.flyToNearestSite();
    expect(
      changed,
      `only ${(changed * 100).toFixed(0)}% of the canvas changed after the click`,
    ).toBeGreaterThan(0.4);
  });
});

function driftMessage(
  level: string,
  sample: {
    cursor: { x: number; y: number };
    indicator: { x: number; y: number };
    drift: number;
    hovered: boolean;
  },
): string {
  return (
    `at ${level} zoom a site was selected ${sample.drift.toFixed(1)}px from its indicator ` +
    `(cursor ${formatPoint(sample.cursor)}, indicator ${formatPoint(sample.indicator)}, ` +
    `hovered=${String(sample.hovered)})`
  );
}

function formatPoint(point: { x: number; y: number }): string {
  return `(${point.x.toFixed(0)}, ${point.y.toFixed(0)})`;
}
