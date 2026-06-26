import { scaleTimeout } from "../utils/timeouts";
import { backgroundFraction, changedFraction, type DecodedImage } from "../utils/screenshotPixels";
import type { GlobePage } from "./globePage";
import type { LandingCanvasSession } from "./landingCanvasSession";
import {
  FLY_MIN_CHANGE,
  NEARBY_RESELECT_MIN_CHANGE,
  RESELECT_GLOBE_SPIKE_MIN,
  SETTLE_MAX_CHANGED_FRACTION,
  TOOLTIP_WAIT_MS,
} from "./landingInteractionConstants";

export async function reselectSiteTrackingZoomOut(
  session: LandingCanvasSession,
  globe: GlobePage,
  name: string,
): Promise<{ peakBackgroundFraction: number; settled: DecodedImage; coneBackground: number }> {
  await session.parkPointer();
  const deepBefore = await session.captureCanvas();
  const coneBackground = backgroundFraction(deepBefore);

  await globe.siteSearch.fill(name);
  const row = globe.siteRow(name).first();
  await row.waitFor({ state: "visible", timeout: scaleTimeout(TOOLTIP_WAIT_MS) });
  await row.click();

  const deadline = Date.now() + scaleTimeout(30_000);
  let previous: DecodedImage | null = null;
  let peakBackgroundFraction = 0;
  let peakAfterMove = 0;
  let sawGlobeReset = false;
  let descendingFromGlobe = false;
  let movedOff = false;
  let settled: DecodedImage | null = null;
  while (Date.now() < deadline) {
    const current = await session.captureCanvas();
    const bg = backgroundFraction(current);
    peakBackgroundFraction = Math.max(peakBackgroundFraction, bg);
    if (changedFraction(deepBefore, current) > FLY_MIN_CHANGE) movedOff = true;

    if (movedOff) {
      if (bg >= peakAfterMove - 0.01) {
        peakAfterMove = Math.max(peakAfterMove, bg);
      } else {
        descendingFromGlobe = true;
      }
      if (peakAfterMove >= coneBackground + RESELECT_GLOBE_SPIKE_MIN) {
        sawGlobeReset = true;
      }
    }

    const stable =
      previous !== null && changedFraction(previous, current) <= SETTLE_MAX_CHANGED_FRACTION;
    if (movedOff && stable) {
      if (sawGlobeReset && descendingFromGlobe) {
        settled = current;
        break;
      }
      if (!sawGlobeReset && changedFraction(deepBefore, current) >= NEARBY_RESELECT_MIN_CHANGE) {
        settled = current;
        break;
      }
    }
    previous = current;
    await session.page.waitForTimeout(scaleTimeout(100));
  }
  if (!settled) throw new Error(`reselecting ${name} never settled into a new fly-in`);

  await session.parkPointer();
  return { peakBackgroundFraction, settled, coneBackground };
}
