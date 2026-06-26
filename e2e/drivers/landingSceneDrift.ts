import { scaleTimeout } from "../utils/timeouts";
import { findMarkers, findOffMarkerProbe, type Point } from "../utils/screenshotPixels";
import type { GlobePage } from "./globePage";
import type { LandingCanvasSession } from "./landingCanvasSession";
import { DEEP_CONTROL_SETTLE_MS, DEEP_PROBE_OFFSET_PX } from "./landingInteractionConstants";

/**
 * One off-marker hover measurement. `cursor` is where the pointer rested (just
 * off the visible marker); `indicator` is where that site's marker actually
 * rendered; `hovered` is whether the site was selected from the off-marker
 * position; `drift` is the cursor↔indicator screen distance when it was (0 when
 * not — no desync). All in page CSS pixels.
 */
export type DriftSample = { cursor: Point; indicator: Point; drift: number; hovered: boolean };

export async function measureDrift(
  session: LandingCanvasSession,
  globe: GlobePage,
): Promise<DriftSample> {
  const box = await session.canvasBox();
  const center: Point = { x: box.width / 2, y: box.height / 2 };

  await session.parkPointer();
  const baseline = await session.captureCanvas();
  const scaleX = baseline.width / box.width;
  const scaleY = baseline.height / box.height;

  const exclude = await globe.panelExclusion(box, scaleX, scaleY);
  const probe = findOffMarkerProbe(baseline, center, exclude);
  if (!probe) {
    throw new Error("no isolated landing marker in view to probe at this zoom level");
  }

  const cursor: Point = { x: box.x + probe.probe.x / scaleX, y: box.y + probe.probe.y / scaleY };
  const indicator: Point = {
    x: box.x + probe.marker.x / scaleX,
    y: box.y + probe.marker.y / scaleY,
  };

  await session.page.mouse.move(cursor.x, cursor.y, { steps: 4 });
  const hovered = await session.tooltipAppeared();

  return {
    cursor,
    indicator,
    hovered,
    drift: hovered ? Math.hypot(cursor.x - indicator.x, cursor.y - indicator.y) : 0,
  };
}

export async function measureDriftAtCenteredSite(
  session: LandingCanvasSession,
  globe: GlobePage,
  stage: string,
): Promise<DriftSample> {
  const expectedName = (await globe.propertiesTitle.textContent())?.trim();
  if (!expectedName) {
    throw new Error(`no flown-in site name in the properties panel at the ${stage} step`);
  }

  const indicator = await findFlownInMarker(session, globe, expectedName, stage);

  let centeredName: string | null = null;
  const settleDeadline = Date.now() + scaleTimeout(DEEP_CONTROL_SETTLE_MS);
  do {
    await session.parkPointer();
    await session.page.mouse.move(indicator.x, indicator.y, { steps: 4 });
    if (await session.tooltipAppeared()) {
      centeredName = await session.hoveredSiteName();
      if (centeredName === expectedName) break;
      centeredName = null;
    }
  } while (Date.now() < settleDeadline);
  if (centeredName === null) {
    throw new Error(`the flown-in site is not clickable at the ${stage} step`);
  }

  await session.parkPointer();
  const cursor: Point = { x: indicator.x + DEEP_PROBE_OFFSET_PX, y: indicator.y };
  await session.page.mouse.move(cursor.x, cursor.y, { steps: 4 });
  const probedName = (await session.tooltipAppeared()) ? await session.hoveredSiteName() : null;
  const desynced = probedName !== null && probedName === centeredName;

  return {
    cursor,
    indicator,
    hovered: desynced,
    drift: desynced ? Math.hypot(cursor.x - indicator.x, cursor.y - indicator.y) : 0,
  };
}

async function findFlownInMarker(
  session: LandingCanvasSession,
  globe: GlobePage,
  expectedName: string,
  stage: string,
): Promise<Point> {
  const box = await session.canvasBox();
  const center: Point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  const candidates: Point[] = [center];
  if (stage === "cone") {
    for (let offset = 20; offset <= 220; offset += 20) {
      candidates.push({ x: center.x, y: center.y + offset });
      candidates.push({ x: center.x - 30, y: center.y + offset });
      candidates.push({ x: center.x + 30, y: center.y + offset });
    }
  }

  await session.parkPointer();
  const baseline = await session.captureCanvas();
  const scaleX = baseline.width / box.width;
  const scaleY = baseline.height / box.height;
  const exclude = await globe.panelExclusion(box, scaleX, scaleY);
  for (const marker of findMarkers(baseline, { x: box.width / 2, y: box.height / 2 }, exclude)) {
    candidates.push({ x: box.x + marker.x / scaleX, y: box.y + marker.y / scaleY });
  }

  const deadline = Date.now() + scaleTimeout(DEEP_CONTROL_SETTLE_MS);
  for (const point of candidates) {
    if (Date.now() > deadline) break;
    await session.parkPointer();
    await session.page.mouse.move(point.x, point.y, { steps: 4 });
    if (!(await session.tooltipAppeared())) continue;
    const name = await session.hoveredSiteName();
    if (name === expectedName) return point;
  }

  throw new Error(`could not locate ${expectedName}'s marker at the ${stage} step`);
}
