import type { Locator, Page } from "@playwright/test";
import { scaleTimeout } from "../utils/timeouts";
import { changedFraction, findMarkers, type DecodedImage } from "../utils/screenshotPixels";
import { GlobePage, type HeatmapResponse, type SiteGeometryResponse } from "./globePage";
import { LandingCanvasSession } from "./landingCanvasSession";
import {
  FLY_ATTEMPTS,
  FLY_MIN_CHANGE,
  TOOLTIP_WAIT_MS,
  WHEEL_TICK,
} from "./landingInteractionConstants";
import {
  measureDrift as measureDriftImpl,
  measureDriftAtCenteredSite as measureDriftAtCenteredSiteImpl,
  type DriftSample,
} from "./landingSceneDrift";
import { reselectSiteTrackingZoomOut as reselectSiteTrackingZoomOutImpl } from "./landingSceneReselect";
import {
  stallSceneTiles as stallSceneTilesImpl,
  stubSiteHeatmap as stubSiteHeatmapImpl,
  suppressSiteHeatmapOverlay as suppressSiteHeatmapOverlayImpl,
} from "./landingSceneRoutes";

export type { DriftSample };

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
  private readonly session: LandingCanvasSession;

  constructor(page: Page) {
    this.page = page;
    this.globe = new GlobePage(page);
    this.session = new LandingCanvasSession(page, this.globe, this.tooltip);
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

    await this.session.parkPointer();
    await this.session.settle();
  }

  /** Screenshot the live canvas as a decoded image. The scene must be stilled
   * (see {@link openStableScene}) so frames are comparable. */
  async captureScene(): Promise<DecodedImage> {
    return this.session.captureCanvas();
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
      await this.page.waitForTimeout(scaleTimeout(4_000));
    } else {
      await this.session.waitForCanvasStable();
    }
    const heatmap = await heatmapPromise;
    await this.session.parkPointer();
    return { geometry, heatmap };
  }

  /** Toggle the "known strewnfields" filter and let the points layer rebuild. */
  async setStrewnfieldFilter(on: boolean): Promise<void> {
    const checkbox = this.globe.strewnfieldFilter;
    if (on) await checkbox.check();
    else await checkbox.uncheck();
    await this.session.settle();
  }

  /** Zoom in by `steps` wheel ticks, then let the scene re-render. */
  async zoomIn(steps: number): Promise<void> {
    await this.session.wheel(-WHEEL_TICK * steps);
  }

  /** Zoom out by `steps` wheel ticks, then let the scene re-render. */
  async zoomOut(steps: number): Promise<void> {
    await this.session.wheel(WHEEL_TICK * steps);
  }

  /** @see landingSceneDrift.measureDrift */
  async measureDrift(): Promise<DriftSample> {
    return measureDriftImpl(this.session, this.globe);
  }

  /** @see landingSceneDrift.measureDriftAtCenteredSite */
  async measureDriftAtCenteredSite(stage: string): Promise<DriftSample> {
    return measureDriftAtCenteredSiteImpl(this.session, this.globe, stage);
  }

  /**
   * Click the nearest visible landing marker and wait for the camera fly-in to settle
   * in the entry-cone view. Returns the fraction of the canvas that changed (before
   * click → after settle). Throws if no marker is in view or the camera never flies.
   * Retries once after a fresh load — a prior spec's long WebGL run in the same worker
   * can leave the GPU briefly unable to render the fly-in on the first attempt.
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
    const box = await this.session.canvasBox();
    const center = { x: box.width / 2, y: box.height / 2 };

    await this.session.parkPointer();
    const before = await this.session.captureCanvas();
    const scaleX = before.width / box.width;
    const scaleY = before.height / box.height;

    const exclude = await this.globe.panelExclusion(box, scaleX, scaleY);
    const markers = findMarkers(before, center, exclude);
    if (markers.length === 0) throw new Error("no landing marker to click");

    for (const marker of markers.slice(0, FLY_ATTEMPTS)) {
      await this.page.mouse.click(box.x + marker.x / scaleX, box.y + marker.y / scaleY);
      if (options?.skipCanvasSettle) {
        await this.globe.propertiesPanel.waitFor({
          state: "visible",
          timeout: scaleTimeout(TOOLTIP_WAIT_MS),
        });
        await this.page.waitForTimeout(scaleTimeout(6_000));
      } else {
        await this.session.waitForCanvasStable();
      }
      const changed = changedFraction(before, await this.session.captureCanvas());
      if (changed > FLY_MIN_CHANGE) {
        await this.session.parkPointer();
        return changed;
      }
    }
    return null;
  }

  /**
   * Switch the scripted camera scene from the oblique cone view to the top-down field
   * view via the properties panel's "Strewn field" toggle, then wait for the ease to
   * settle.
   */
  async advanceToField(): Promise<void> {
    await this.session.parkPointer();
    await this.fieldViewToggle.waitFor({
      state: "visible",
      timeout: scaleTimeout(TOOLTIP_WAIT_MS),
    });
    await this.fieldViewToggle.click();
    await this.session.waitForCanvasStable();
    await this.session.parkPointer();
  }

  /**
   * Flip to the top-down field view but *don't* wait for the canvas to go still — the field
   * view is exactly where the predicted-heatmap overlay plays its loading animation.
   */
  async toggleToFieldViewWithoutSettling(): Promise<void> {
    await this.session.parkPointer();
    await this.fieldViewToggle.waitFor({
      state: "visible",
      timeout: scaleTimeout(TOOLTIP_WAIT_MS),
    });
    await this.fieldViewToggle.click();
  }

  async suppressSiteHeatmapOverlay(): Promise<void> {
    await suppressSiteHeatmapOverlayImpl(this.page);
  }

  async stubSiteHeatmap(payload: HeatmapResponse): Promise<void> {
    await stubSiteHeatmapImpl(this.page, payload);
  }

  async stallSceneTiles(): Promise<void> {
    await stallSceneTilesImpl(this.page);
  }

  async measureCanvasMotion(settleMs: number, frames: number, gapMs: number): Promise<number> {
    return this.session.measureCanvasMotion(settleMs, frames, gapMs);
  }

  async reselectSiteTrackingZoomOut(
    name: string,
  ): Promise<{ peakBackgroundFraction: number; settled: DecodedImage; coneBackground: number }> {
    return reselectSiteTrackingZoomOutImpl(this.session, this.globe, name);
  }
}
