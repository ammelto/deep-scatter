import type { Locator, Page } from "@playwright/test";
import { scaleTimeout } from "../utils/timeouts";
import {
  backgroundFraction,
  changedFraction,
  decodePng,
  findMarkers,
  findOffMarkerProbe,
  type DecodedImage,
  type Point,
} from "../utils/screenshotPixels";
import { GlobePage, type HeatmapResponse, type SiteGeometryResponse } from "./globePage";

/**
 * One off-marker hover measurement. `cursor` is where the pointer rested (just
 * off the visible marker); `indicator` is where that site's marker actually
 * rendered; `hovered` is whether the site was selected from the off-marker
 * position; `drift` is the cursor↔indicator screen distance when it was (0 when
 * not — no desync). All in page CSS pixels.
 */
export type DriftSample = { cursor: Point; indicator: Point; drift: number; hovered: boolean };

// Mouse-wheel ticks per zoom step. OrbitControls dollies toward the globe centre;
// negative deltaY zooms in, positive zooms out.
const WHEEL_TICK = 120;

// The heavy 32k-instance scene makes a hover register slowly (raycast + React
// re-render), so the tooltip can take several seconds to appear. Measured ~4.5s.
const TOOLTIP_WAIT_MS = 8_000;

// Markers to try clicking before giving up on a fly-in, and the change fraction
// that distinguishes a real fly-in from a missed click.
const FLY_ATTEMPTS = 5;
const FLY_MIN_CHANGE = 0.5;

// How far off the centred site we hover at a deep scene step. Well outside the pinpoint
// marker (and past the product's on-screen pick floor), so a correctly-sized pick area
// selects nothing — only a desync would still select the site from here.
const DEEP_PROBE_OFFSET_PX = 45;

// Budget for the centred site to settle onto screen centre after a phase change, where
// we re-hover until the camera ease (and heatmap) finish and the marker selects.
const DEEP_CONTROL_SETTLE_MS = 20_000;

/**
 * Driver for hovering and clicking landing sites on the live globe. The globe is
 * a WebGL canvas, so this driver works in pixels: it screenshots the real canvas
 * (via `page.screenshot({ clip })`, which skips the element-stability wait that
 * stalls on a continuously-rendering canvas) and reasons about the orange markers.
 * Keeps every selector, wait, wheel, and pixel-to-CSS conversion here so specs
 * stay in product terms.
 */
export class LandingInteractionPage {
  readonly page: Page;
  readonly globe: GlobePage;

  constructor(page: Page) {
    this.page = page;
    this.globe = new GlobePage(page);
  }

  /** The cursor-following tooltip; present only while a site is hovered. */
  get tooltip(): Locator {
    return this.page.locator(".tooltip");
  }

  /** The properties panel's "Strewn field" view toggle — flips the camera to the
   * top-down field view (the panel's other toggle holds the entry-cone view). */
  get fieldViewToggle(): Locator {
    return this.page.getByTestId("view-toggle-field");
  }

  /**
   * Load the app with the satellite tiles disabled (`?tiles=off`) and wait for the
   * full-stack landings round-trip and the rendered scene. The globe no longer
   * auto-rotates, so it already holds still; turning the tiles off leaves only the
   * markers for detection and keeps the journey secret-free (no STADIA_KEY).
   */
  async openStableScene(): Promise<void> {
    await this.openScene("?tiles=off");
  }

  /**
   * Like {@link openStableScene} but with the satellite tiles **on** (no `?tiles=off`), so
   * the street/POI basemap streams in as the camera flies down. Needs `STADIA_KEY` on the
   * service. Used by the map-legibility journey, which has to see the real map.
   */
  async openSceneWithTiles(): Promise<void> {
    await this.openScene("");
  }

  private async openScene(search: string): Promise<void> {
    const landings = this.globe.waitForLandings();
    await this.globe.goto(search);
    await this.globe.canvas.waitFor({ state: "visible", timeout: scaleTimeout(30_000) });
    await landings;
    await this.globe.landingsCount.waitFor({ state: "visible", timeout: scaleTimeout(15_000) });

    await this.parkPointer();
    await this.settle();
  }

  /** Screenshot the live canvas as a decoded image. The scene must be stilled
   * (see {@link openStableScene}) so frames are comparable. */
  async captureScene(): Promise<DecodedImage> {
    return this.captureCanvas();
  }

  /**
   * Fly into a site by name the way a user does: search for it, click its row, then wait
   * for both live round-trips — the fast geometry (cone + verdict) and the slower predicted
   * heatmap (its own endpoint) — plus the camera fly-in to settle. Both waits are armed
   * before the click so neither response is missed. Returns both payloads for assertion.
   */
  async flyToSiteByName(
    name: string,
  ): Promise<{ geometry: SiteGeometryResponse; heatmap: HeatmapResponse }> {
    const geometryPromise = this.globe.waitForSiteGeometry(name);
    const heatmapPromise = this.globe.waitForSiteHeatmap(name);

    await this.globe.siteSearch.fill(name);
    const row = this.globe.siteRow(name).first();
    await row.waitFor({ state: "visible", timeout: scaleTimeout(TOOLTIP_WAIT_MS) });
    await row.click();

    const geometry = await geometryPromise;
    await this.waitForCanvasStable();
    // The heatmap rides a slower endpoint (the inference Space can cold-start); it may
    // still be in flight after the camera settles.
    const heatmap = await heatmapPromise;
    await this.parkPointer();
    return { geometry, heatmap };
  }

  /** Toggle the "Has strewnfield" filter and let the points layer rebuild. */
  async setStrewnfieldFilter(on: boolean): Promise<void> {
    const checkbox = this.globe.strewnfieldFilter;
    if (on) await checkbox.check();
    else await checkbox.uncheck();
    await this.settle();
  }

  /** Zoom in by `steps` wheel ticks, then let the scene re-render. */
  async zoomIn(steps: number): Promise<void> {
    await this.wheel(-WHEEL_TICK * steps);
  }

  /** Zoom out by `steps` wheel ticks, then let the scene re-render. */
  async zoomOut(steps: number): Promise<void> {
    await this.wheel(WHEEL_TICK * steps);
  }

  /**
   * Locate the visible landing marker nearest screen centre (via pixel detection) and
   * measure the cursor↔indicator desync there. Correctly the pickable area matches the
   * visible marker, so hovering just *clear* of it selects nothing (drift 0); a desync
   * (oversized pick region) lets a far-off cursor select the site, so its indicator
   * renders well away from the cursor. Throws when no isolated marker is in view (a
   * loud failure beats a silent skip). Used at the shallow zoom levels, where pixel
   * detection of the markers against the globe is reliable.
   */
  async measureDrift(): Promise<DriftSample> {
    const box = await this.canvasBox();
    const center: Point = { x: box.width / 2, y: box.height / 2 };

    await this.parkPointer();
    const baseline = await this.captureCanvas();
    const scaleX = baseline.width / box.width;
    const scaleY = baseline.height / box.height;

    const exclude = await this.globe.panelExclusion(box, scaleX, scaleY);
    const probe = findOffMarkerProbe(baseline, center, exclude);
    if (!probe) {
      throw new Error("no isolated landing marker in view to probe at this zoom level");
    }

    const cursor: Point = { x: box.x + probe.probe.x / scaleX, y: box.y + probe.probe.y / scaleY };
    const indicator: Point = {
      x: box.x + probe.marker.x / scaleX,
      y: box.y + probe.marker.y / scaleY,
    };

    await this.page.mouse.move(cursor.x, cursor.y, { steps: 4 });
    const hovered = await this.tooltipAppeared();

    return {
      cursor,
      indicator,
      hovered,
      drift: hovered ? Math.hypot(cursor.x - indicator.x, cursor.y - indicator.y) : 0,
    };
  }

  /**
   * Measure the cursor↔indicator desync at a deep, centred scene step. The scripted
   * scene keeps the impact point as the orbit target through every step (the oblique
   * cone and top-down field steps alike), so the site sits at the screen centre (the
   * indicator); the on-screen marker is a pinpoint there — and at the oblique cone step
   * a foreshortened sliver. We first confirm the centred site is still *clickable on its
   * marker* (hover the centre → it selects), the positive "clickable here" control, and
   * record *which* site that is; then hover `DEEP_PROBE_OFFSET_PX` off centre.
   *
   * The desync we guard against is the *centred* site's pick area ballooning past its
   * drawn marker, so a far-off cursor re-selects it. The cone step frames the whole
   * uncertainty cone, which over a marker-dense region pulls back far enough that other,
   * genuinely-nearby sites' pinpoints also fall within the probe — selecting one of those
   * is correct picking, not a desync. So the probe only counts as drift when it re-selects
   * *the same centred site* from off its marker; a different neighbour (or nothing) is fine.
   * Detection-free — at this depth the dark terrain and panel UI fool pixel detection, but
   * the centred geometry and its name are known. `stage` names the step in errors.
   */
  async measureDriftAtCenteredSite(stage: string): Promise<DriftSample> {
    const box = await this.canvasBox();
    const indicator: Point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

    // Positive control: the centred site is clickable at its own location. Record its
    // name so the off-marker probe can tell a desync (this same site, re-selected from
    // far off) from a legitimate neighbouring marker at this wide framing. The phase's
    // camera ease (and the heatmap streaming in) can still be settling the marker onto
    // centre when we arrive, and a hover only raycasts on a *move* — so re-hover centre
    // until it selects (each attempt nudges off and back to fire a fresh pick), failing
    // only if it never becomes clickable within the settle budget.
    let centeredName: string | null = null;
    const settleDeadline = Date.now() + scaleTimeout(DEEP_CONTROL_SETTLE_MS);
    do {
      await this.parkPointer();
      await this.page.mouse.move(indicator.x, indicator.y, { steps: 4 });
      if (await this.tooltipAppeared()) {
        centeredName = await this.hoveredSiteName();
        break;
      }
    } while (Date.now() < settleDeadline);
    if (centeredName === null) {
      throw new Error(`the centred site is not clickable at the ${stage} step`);
    }

    // Desync probe: hover well clear of the pinpoint marker. Only re-selecting the *same*
    // centred site from here is a desync; a different neighbour's marker, or nothing, is
    // correct picking and leaves the drift at 0.
    await this.parkPointer();
    const cursor: Point = { x: indicator.x + DEEP_PROBE_OFFSET_PX, y: indicator.y };
    await this.page.mouse.move(cursor.x, cursor.y, { steps: 4 });
    const probedName = (await this.tooltipAppeared()) ? await this.hoveredSiteName() : null;
    const desynced = probedName !== null && probedName === centeredName;

    return {
      cursor,
      indicator,
      hovered: desynced,
      drift: desynced ? Math.hypot(cursor.x - indicator.x, cursor.y - indicator.y) : 0,
    };
  }

  /**
   * Click the nearest visible landing marker and wait for the camera fly-in to
   * settle at the surface (the deepest zoom). Returns the fraction of the canvas
   * that changed (before click → after settle): a real fly-to dives the camera in,
   * so most of the frame changes. Throws if no marker is in view or the camera
   * never settles. Used both to exercise the click path and to reach deep zoom,
   * where the pick/visual desync is largest.
   */
  async flyToNearestSite(): Promise<number> {
    const box = await this.canvasBox();
    const center: Point = { x: box.width / 2, y: box.height / 2 };

    await this.parkPointer();
    const before = await this.captureCanvas();
    const scaleX = before.width / box.width;
    const scaleY = before.height / box.height;

    const exclude = await this.globe.panelExclusion(box, scaleX, scaleY);
    const markers = findMarkers(before, center, exclude);
    if (markers.length === 0) throw new Error("no landing marker to click");

    // A registered click always dives all the way to the surface, so the change
    // fraction is bimodal: ~0 when the click misses the (small) pick disc, ~1 on a
    // real fly-in. Retry the next-nearest marker until one actually flies.
    for (const marker of markers.slice(0, FLY_ATTEMPTS)) {
      await this.page.mouse.click(box.x + marker.x / scaleX, box.y + marker.y / scaleY);
      await this.waitForCanvasStable();
      const changed = changedFraction(before, await this.captureCanvas());
      if (changed > FLY_MIN_CHANGE) {
        await this.parkPointer();
        return changed;
      }
    }
    throw new Error("clicking a landing did not fly the camera in");
  }

  /**
   * Switch the scripted camera scene from the oblique cone view to the top-down field
   * view via the properties panel's "Strewn field" toggle, then wait for the ease to
   * settle. The orbit target stays on the impact point, so the site remains centred —
   * only the view changes — leaving `measureDriftAtCenteredSite` valid at the new view.
   * Throws if the panel isn't showing a flown-in scene to switch.
   */
  async advanceToField(): Promise<void> {
    await this.parkPointer();
    await this.fieldViewToggle.waitFor({
      state: "visible",
      timeout: scaleTimeout(TOOLTIP_WAIT_MS),
    });
    await this.fieldViewToggle.click();
    await this.waitForCanvasStable();
    await this.parkPointer();
  }

  /**
   * Pick a *different* site by name **while already flown into another one**, and watch the
   * camera the whole way. The product doesn't cut straight across: it resets the fly-in
   * through the globe — running the scene's exit pull-back back out to the whole globe, then
   * re-entering at the picked site. We click the new site's row (without awaiting its
   * round-trips, so we don't miss the motion) and poll the live canvas until it settles into
   * the new scene, recording the *most globe-like* frame seen along the way: its peak
   * `backgroundFraction` (the space around the small globe). A reset shows a clear background
   * spike between the two deep views; a straight cut never does. Returns that peak and the
   * settled frame. Throws if the camera never moves off the first site or never settles.
   */
  async reselectSiteTrackingZoomOut(
    name: string,
  ): Promise<{ peakBackgroundFraction: number; settled: DecodedImage }> {
    await this.parkPointer();
    const deepBefore = await this.captureCanvas();
    // The first site's deep view fills the frame, so almost no space shows; a settled new
    // scene must be just as deep. The globe the camera passes back through, by contrast,
    // shows far more space — so guarding settle on a deep frame keeps the poll from locking
    // onto the brief globe view mid-reset and mistaking it for the new scene.
    const deepLevel = backgroundFraction(deepBefore) + 0.15;

    await this.globe.siteSearch.fill(name);
    const row = this.globe.siteRow(name).first();
    await row.waitFor({ state: "visible", timeout: scaleTimeout(TOOLTIP_WAIT_MS) });
    await row.click();

    // Poll the canvas through the reselect: track the peak space/background fraction (the
    // globe-reset signal) and detect settle (two near-identical *deep* frames). Only accept
    // a settle once the camera has actually left the first site, so the still frames before
    // the pull-back begins can't be mistaken for the new scene having arrived.
    const deadline = Date.now() + scaleTimeout(30_000);
    let previous: DecodedImage | null = null;
    let peakBackgroundFraction = 0;
    let movedOff = false;
    let settled: DecodedImage | null = null;
    while (Date.now() < deadline) {
      const current = await this.captureCanvas();
      peakBackgroundFraction = Math.max(peakBackgroundFraction, backgroundFraction(current));
      if (changedFraction(deepBefore, current) > FLY_MIN_CHANGE) movedOff = true;
      if (
        movedOff &&
        backgroundFraction(current) <= deepLevel &&
        previous &&
        changedFraction(previous, current) <= SETTLE_MAX_CHANGED_FRACTION
      ) {
        settled = current;
        break;
      }
      previous = current;
      await this.page.waitForTimeout(scaleTimeout(250));
    }
    if (!settled) throw new Error(`reselecting ${name} never settled into a new fly-in`);

    await this.parkPointer();
    return { peakBackgroundFraction, settled };
  }

  private async wheel(deltaY: number): Promise<void> {
    const box = await this.canvasBox();
    await this.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await this.page.mouse.wheel(0, deltaY);
    await this.settle();
  }

  // Park the cursor over the control panel: it sits above the canvas, so the
  // pointer leaves the globe and any hover (and its sphere) clears.
  private async parkPointer(): Promise<void> {
    await this.page.mouse.move(20, 20);
    await this.tooltip.waitFor({ state: "hidden", timeout: scaleTimeout(TOOLTIP_WAIT_MS) });
  }

  // The site name shown in the (already-visible) tooltip, used to tell which marker a
  // hover landed on — a centred site re-selected off its marker (a desync) from a
  // genuinely-nearby neighbour. Null when the tooltip carries no name.
  private async hoveredSiteName(): Promise<string | null> {
    return this.page.locator(".tooltip__name").textContent();
  }

  // After a pointer move, the tooltip needs the (slow) raycast + React render to
  // land before it appears; a miss returns false once the window elapses.
  private async tooltipAppeared(): Promise<boolean> {
    try {
      await this.tooltip.waitFor({ state: "visible", timeout: scaleTimeout(TOOLTIP_WAIT_MS) });
      return true;
    } catch {
      return false;
    }
  }

  private async captureCanvas(): Promise<DecodedImage> {
    const box = await this.canvasBox();
    const buffer = await this.page.screenshot({
      clip: { x: box.x, y: box.y, width: box.width, height: box.height },
    });
    return decodePng(buffer);
  }

  private async canvasBox(): Promise<{ x: number; y: number; width: number; height: number }> {
    const box = await this.globe.canvas.boundingBox();
    if (!box) throw new Error("canvas has no bounding box");
    return box;
  }

  // Poll until two consecutive canvas frames are nearly identical — the fly-in
  // eases the camera in, so the canvas churns until it arrives.
  private async waitForCanvasStable(): Promise<void> {
    const deadline = Date.now() + scaleTimeout(20_000);
    let previous: DecodedImage | null = null;
    while (Date.now() < deadline) {
      const current = await this.captureCanvas();
      if (previous && changedFraction(previous, current) <= SETTLE_MAX_CHANGED_FRACTION) return;
      previous = current;
      await this.page.waitForTimeout(scaleTimeout(400));
    }
    throw new Error("camera fly-in never settled");
  }

  private async settle(): Promise<void> {
    await this.page.waitForTimeout(scaleTimeout(500));
  }
}

// Fraction of sampled pixels allowed to differ between consecutive frames before
// the view counts as "still".
const SETTLE_MAX_CHANGED_FRACTION = 0.01;
