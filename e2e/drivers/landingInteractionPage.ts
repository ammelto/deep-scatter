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
// that distinguishes a real fly-in from a missed click. The entry-cone camera
// frames the whole cone at ~40° with visible sky, so the globe→cone transition
// changes fewer pixels than a tight terrain fill would.
const FLY_ATTEMPTS = 5;
const FLY_MIN_CHANGE = 0.35;

// How far off the centred site we hover at a deep scene step. Well outside the pinpoint
// marker (and past the product's on-screen pick floor), so a correctly-sized pick area
// selects nothing — only a desync would still select the site from here.
const DEEP_PROBE_OFFSET_PX = 45;

// Budget for the centred site to settle onto screen centre after a phase change, where
// we re-hover until the camera ease (and heatmap) finish and the marker selects.
const DEEP_CONTROL_SETTLE_MS = 20_000;

// How long `stallSceneTiles` holds each basemap-patch tile before answering it. Long enough
// to outlast a full fly-in + the loading-animation measurement, so the heatmap overlay never
// settles out of its loading look mid-test.
const TILE_STALL_MS = 60_000;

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
    await this.globe.siteTotalCount.waitFor({ state: "visible", timeout: scaleTimeout(15_000) });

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
   *
   * With `skipCanvasSettle`, waits for the properties panel and the camera ease budget
   * instead of pixel-stillness — use when basemap tiles (or a reframing ease as geometry
   * loads) keep the canvas moving even though the scripted camera has settled.
   */
  async flyToSiteByName(
    name: string,
    options?: { skipCanvasSettle?: boolean },
  ): Promise<{ geometry: SiteGeometryResponse; heatmap: HeatmapResponse }> {
    const geometryPromise = this.globe.waitForSiteGeometry(name);
    const heatmapPromise = this.globe.waitForSiteHeatmap(name);

    await this.globe.siteSearch.fill(name);
    const row = this.globe.siteRow(name).first();
    await row.waitFor({ state: "visible", timeout: scaleTimeout(TOOLTIP_WAIT_MS) });
    await row.click();

    const geometry = await geometryPromise;
    if (options?.skipCanvasSettle) {
      await this.globe.propertiesPanel.waitFor({
        state: "visible",
        timeout: scaleTimeout(TOOLTIP_WAIT_MS),
      });
      // FLY_DURATION ≈ 1.1s plus slack for a per-site framing-sphere re-ease.
      await this.page.waitForTimeout(scaleTimeout(4_000));
    } else {
      await this.waitForCanvasStable();
    }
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
   * Measure the cursor↔indicator desync at a deep scene step for the flown-in site.
   * The top-down field step keeps the impact point as the orbit target, so the marker
   * sits at screen centre. The oblique cone step frames the whole uncertainty cone and
   * looks at its bounding-sphere centre, so the impact marker sits below centre — we
   * locate it by name instead of assuming the canvas midpoint.
   *
   * We first confirm the flown-in site is *clickable on its marker* (positive control),
   * then hover `DEEP_PROBE_OFFSET_PX` off that marker. The desync we guard against is the
   * pick area ballooning past the drawn marker so a far-off cursor re-selects the same
   * site. Over a marker-dense region the wide cone framing can put neighbours within the
   * probe — selecting one of those is correct picking, not a desync. `stage` names the
   * step in errors.
   */
  async measureDriftAtCenteredSite(stage: string): Promise<DriftSample> {
    const expectedName = (await this.globe.propertiesTitle.textContent())?.trim();
    if (!expectedName) {
      throw new Error(`no flown-in site name in the properties panel at the ${stage} step`);
    }

    const indicator = await this.findFlownInMarker(expectedName, stage);

    // Positive control: the flown-in site is clickable at its marker. Record its name so
    // the off-marker probe can tell a desync (this same site, re-selected from far off)
    // from a legitimate neighbouring marker at this wide framing.
    let centeredName: string | null = null;
    const settleDeadline = Date.now() + scaleTimeout(DEEP_CONTROL_SETTLE_MS);
    do {
      await this.parkPointer();
      await this.page.mouse.move(indicator.x, indicator.y, { steps: 4 });
      if (await this.tooltipAppeared()) {
        centeredName = await this.hoveredSiteName();
        if (centeredName === expectedName) break;
        centeredName = null;
      }
    } while (Date.now() < settleDeadline);
    if (centeredName === null) {
      throw new Error(`the flown-in site is not clickable at the ${stage} step`);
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
   * Click the nearest visible landing marker and wait for the camera fly-in to settle
   * in the entry-cone view. Returns the fraction of the canvas that changed (before
   * click → after settle). Throws if no marker is in view or the camera never flies.
   * Retries once after a fresh load — a prior spec's long WebGL run in the same worker
   * can leave the GPU briefly unable to render the fly-in on the first attempt.
   *
   * With `skipCanvasSettle`, waits for the properties panel and the cone ease budget
   * (including the per-site framing-sphere hold) instead of pixel-stillness.
   */
  async flyToNearestSite(options?: { skipCanvasSettle?: boolean }): Promise<number> {
    for (let round = 0; round < 2; round++) {
      const changed = await this.tryFlyToNearestSite(options);
      if (changed !== null) return changed;
      if (round === 0) await this.openStableScene();
    }
    throw new Error("clicking a landing did not fly the camera in");
  }

  private async tryFlyToNearestSite(options?: {
    skipCanvasSettle?: boolean;
  }): Promise<number | null> {
    const box = await this.canvasBox();
    const center: Point = { x: box.width / 2, y: box.height / 2 };

    await this.parkPointer();
    const before = await this.captureCanvas();
    const scaleX = before.width / box.width;
    const scaleY = before.height / box.height;

    const exclude = await this.globe.panelExclusion(box, scaleX, scaleY);
    const markers = findMarkers(before, center, exclude);
    if (markers.length === 0) throw new Error("no landing marker to click");

    // A registered click always dives into the entry-cone view, so the change fraction
    // is bimodal: ~0 when the click misses the (small) pick disc, ~1 on a real fly-in.
    // Retry the next-nearest marker until one actually flies.
    for (const marker of markers.slice(0, FLY_ATTEMPTS)) {
      await this.page.mouse.click(box.x + marker.x / scaleX, box.y + marker.y / scaleY);
      if (options?.skipCanvasSettle) {
        await this.globe.propertiesPanel.waitFor({
          state: "visible",
          timeout: scaleTimeout(TOOLTIP_WAIT_MS),
        });
        // FLY_DURATION + CONE_FRAME_WAIT_SEC + slack for a framing-sphere re-ease.
        await this.page.waitForTimeout(scaleTimeout(6_000));
      } else {
        await this.waitForCanvasStable();
      }
      const changed = changedFraction(before, await this.captureCanvas());
      if (changed > FLY_MIN_CHANGE) {
        await this.parkPointer();
        return changed;
      }
    }
    return null;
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
   * Flip to the top-down field view but *don't* wait for the canvas to go still — the field
   * view is exactly where the predicted-heatmap overlay plays its loading animation, so the
   * canvas is *meant* to keep moving here while the field hasn't settled. (Use this, not
   * {@link advanceToField}, when the animation is the thing under test: that helper waits for
   * stability and would hang on a correctly-animating overlay.)
   */
  async toggleToFieldViewWithoutSettling(): Promise<void> {
    await this.parkPointer();
    await this.fieldViewToggle.waitFor({
      state: "visible",
      timeout: scaleTimeout(TOOLTIP_WAIT_MS),
    });
    await this.fieldViewToggle.click();
  }

  /**
   * Answer every predicted-heatmap request with 404 so the overlay never mounts — the
   * landing markers under the impact point stay pickable for cone-step hover assertions.
   * (A pending route would leave status at `loading`, which still draws the overlay.)
   */
  async suppressSiteHeatmapOverlay(): Promise<void> {
    await this.page.route(/\/api\/site-geometry\/[^/]+\/heatmap(\?.*)?$/, async (route) => {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ detail: "heatmap suppressed for e2e" }),
      });
    });
  }

  /**
   * Serve a fixed predicted-heatmap payload for `/api/site-geometry/{name}/heatmap`, so the
   * overlay's `loading → ready` transition is deterministic and doesn't ride on the external
   * inference Space's availability. The shader's *loading animation* is procedural and pays no
   * attention to the heatmap's contents — it's the client-side per-frame draw that's under
   * test here — so a synthetic peaked field is enough to drive the state machine to "ready".
   * (The sibling spec keeps the live round-trip for the data-correctness contract.) Install
   * before opening the scene.
   */
  async stubSiteHeatmap(payload: HeatmapResponse): Promise<void> {
    await this.page.route(/\/api\/site-geometry\/[^/]+\/heatmap(\?.*)?$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
    });
  }

  /**
   * Stall the scene's preloaded basemap tiles (`/api/tiles/**`) for a long, fixed hold so the
   * strewn-field overlay stays in its pre-settle *loading look* — `sceneTilesLoadingAtom`
   * stays true, so the heatmap never settles into its static field while we measure. Each
   * held request is finally answered with a 1×1 PNG (rather than aborted, which the tile
   * preloader treats as "tile settled" and would clear the loading state), so no real Stadia
   * tiles — and so no `STADIA_KEY` — are needed. Install before opening the scene.
   */
  async stallSceneTiles(): Promise<void> {
    // 1×1 transparent PNG.
    const onePixelPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
      "base64",
    );
    await this.page.route("**/api/tiles/**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, scaleTimeout(TILE_STALL_MS)));
      try {
        await route.fulfill({ status: 200, contentType: "image/png", body: onePixelPng });
      } catch {
        // The page/context closed before the hold elapsed (test already finished) — nothing
        // left to answer.
      }
    });
  }

  /**
   * Quantify how much the live canvas is moving on its own: wait `settleMs` for any camera
   * ease to finish, then sample `frames` screenshots `gapMs` apart and return the *largest*
   * change fraction between consecutive ones. With the camera settled, the only thing left
   * that should move is the overlay's loading shader — so this is the "is the loading
   * animation actually playing" signal (≈0 when frozen, clearly above the stillness floor
   * when animating). The max over several pairs tolerates an unlucky capture landing on a
   * slow part of the drift.
   */
  async measureCanvasMotion(settleMs: number, frames: number, gapMs: number): Promise<number> {
    await this.parkPointer();
    await this.page.waitForTimeout(scaleTimeout(settleMs));
    let previous = await this.captureCanvas();
    let maxChange = 0;
    for (let frame = 1; frame < frames; frame++) {
      await this.page.waitForTimeout(scaleTimeout(gapMs));
      const current = await this.captureCanvas();
      maxChange = Math.max(maxChange, changedFraction(previous, current));
      previous = current;
    }
    return maxChange;
  }

  /**
   * Pick a *different* site by name **while already flown into another one**, and watch the
   * camera the whole way. Nearby sites pull back only proportionally; far ones still reset
   * through the globe. We click the new site's row (without awaiting its round-trips, so we
   * don't miss the motion) and poll the live canvas until it settles into the new scene,
   * recording the peak `backgroundFraction` along the way. Returns that peak and the settled
   * frame. Throws if the camera never moves off the first site or never settles.
   */
  async reselectSiteTrackingZoomOut(
    name: string,
  ): Promise<{ peakBackgroundFraction: number; settled: DecodedImage; coneBackground: number }> {
    await this.parkPointer();
    const deepBefore = await this.captureCanvas();
    const coneBackground = backgroundFraction(deepBefore);

    await this.globe.siteSearch.fill(name);
    const row = this.globe.siteRow(name).first();
    await row.waitFor({ state: "visible", timeout: scaleTimeout(TOOLTIP_WAIT_MS) });
    await row.click();

    // Poll through the reselect. Far sites show a globe excursion (peak background clearly
    // above the first cone view); nearby sites skip that spike but still move before settling.
    const deadline = Date.now() + scaleTimeout(30_000);
    let previous: DecodedImage | null = null;
    let peakBackgroundFraction = 0;
    let peakAfterMove = 0;
    let sawGlobeReset = false;
    let descendingFromGlobe = false;
    let movedOff = false;
    let settled: DecodedImage | null = null;
    while (Date.now() < deadline) {
      const current = await this.captureCanvas();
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
        previous !== null &&
        changedFraction(previous, current) <= SETTLE_MAX_CHANGED_FRACTION;
      if (movedOff && stable) {
        if (sawGlobeReset && descendingFromGlobe) {
          settled = current;
          break;
        }
        if (
          !sawGlobeReset &&
          changedFraction(deepBefore, current) >= NEARBY_RESELECT_MIN_CHANGE
        ) {
          settled = current;
          break;
        }
      }
      previous = current;
      await this.page.waitForTimeout(scaleTimeout(100));
    }
    if (!settled) throw new Error(`reselecting ${name} never settled into a new fly-in`);

    await this.parkPointer();
    return { peakBackgroundFraction, settled, coneBackground };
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

  /**
   * Screen position (page CSS px) where the flown-in site's marker can be hovered.
   * Field view: impact point is centred. Cone view: camera targets the cone's bounding
   * centre, so the impact marker sits below screen centre — try pixel-detected markers
   * and a vertical search band before giving up.
   */
  private async findFlownInMarker(expectedName: string, stage: string): Promise<Point> {
    const box = await this.canvasBox();
    const center: Point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

    const candidates: Point[] = [center];
    if (stage === "cone") {
      // Cone framing lifts the orbit target above the impact apex; the marker reads below centre.
      for (let offset = 20; offset <= 220; offset += 20) {
        candidates.push({ x: center.x, y: center.y + offset });
        candidates.push({ x: center.x - 30, y: center.y + offset });
        candidates.push({ x: center.x + 30, y: center.y + offset });
      }
    }

    await this.parkPointer();
    const baseline = await this.captureCanvas();
    const scaleX = baseline.width / box.width;
    const scaleY = baseline.height / box.height;
    const exclude = await this.globe.panelExclusion(box, scaleX, scaleY);
    for (const marker of findMarkers(baseline, { x: box.width / 2, y: box.height / 2 }, exclude)) {
      candidates.push({ x: box.x + marker.x / scaleX, y: box.y + marker.y / scaleY });
    }

    const deadline = Date.now() + scaleTimeout(DEEP_CONTROL_SETTLE_MS);
    for (const point of candidates) {
      if (Date.now() > deadline) break;
      await this.parkPointer();
      await this.page.mouse.move(point.x, point.y, { steps: 4 });
      if (!(await this.tooltipAppeared())) continue;
      const name = await this.hoveredSiteName();
      if (name === expectedName) return point;
    }

    throw new Error(`could not locate ${expectedName}'s marker at the ${stage} step`);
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
/** Minimum background spike above the first cone view to count as a globe reset. */
const RESELECT_GLOBE_SPIKE_MIN = 0.06;
/** Minimum canvas change for a nearby reselect that skips the globe excursion. */
const NEARBY_RESELECT_MIN_CHANGE = 0.08;
