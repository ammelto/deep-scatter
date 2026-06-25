import type { Page } from "@playwright/test";
import { scaleTimeout } from "../utils/timeouts";
import { countMarkers, decodePng, type MarkerColor } from "../utils/screenshotPixels";
import { GlobePage } from "./globePage";

/**
 * Driver for the source filter chips ("NASA" / "Met Bull"). Both marker layers ride
 * on the globe at once — NASA landings (white) and the Meteoritical Bulletin falls
 * (amber). The markers are WebGL instances on a canvas Playwright can't see through
 * with selectors, so this driver screenshots the live `<canvas>` and *counts* the
 * visible markers of each layer by core colour. A source chip is proven by the
 * count of the *other* layer crossing zero when it's selected. Keeps all the
 * selector/screenshot/pixel knowledge here so the spec reads in product terms.
 */
export class SourceFilterPage {
  readonly page: Page;
  readonly globe: GlobePage;

  constructor(page: Page) {
    this.page = page;
    this.globe = new GlobePage(page);
  }

  /**
   * Load the app with the satellite tiles disabled (`?tiles=off`, so only the
   * markers sit on the base globe and pixel counts stay deterministic and
   * secret-free), then wait for both layers' full-stack round-trips and the
   * rendered scene to settle. With no source chip selected, both layers draw.
   */
  async open(): Promise<void> {
    const landings = this.globe.waitForLandings();
    const metbull = this.globe.waitForMetbullSites();
    await this.globe.goto("?tiles=off");
    await this.globe.canvas.waitFor({ state: "visible", timeout: scaleTimeout(30_000) });
    await landings;
    await metbull;
    await this.globe.landingsCount.waitFor({ state: "visible", timeout: scaleTimeout(15_000) });
    await this.globe.metbullCount.waitFor({ state: "visible", timeout: scaleTimeout(15_000) });
    await this.parkPointer();
    await this.settle();
  }

  /** Flip the "NASA" source chip and let the points layers rebuild. */
  async setNasaFilter(on: boolean): Promise<void> {
    if (on) await this.globe.nasaFilter.check();
    else await this.globe.nasaFilter.uncheck();
    await this.settle();
  }

  /** Flip the "Met Bull" source chip and let the points layers rebuild. */
  async setMetbullFilter(on: boolean): Promise<void> {
    if (on) await this.globe.metbullFilter.check();
    else await this.globe.metbullFilter.uncheck();
    await this.settle();
  }

  /** Number of visible white NASA-landing markers on the globe right now. */
  async countLandingMarkers(): Promise<number> {
    return this.countMarkersOfColor("white");
  }

  /** Number of visible amber metbull markers on the globe right now. */
  async countMetbullMarkers(): Promise<number> {
    return this.countMarkersOfColor("amber");
  }

  private async countMarkersOfColor(color: MarkerColor): Promise<number> {
    const box = await this.canvasBox();
    const image = decodePng(
      await this.page.screenshot({
        // `clip` skips the element-stability wait that would otherwise stall on a
        // continuously-rendering canvas.
        clip: { x: box.x, y: box.y, width: box.width, height: box.height },
      }),
    );
    // The screenshot is in decoded pixels, which may be scaled from CSS pixels by
    // the device pixel ratio; the panel's measured DOM box is mapped into that space
    // so its amber count badge is never miscounted as a metbull marker.
    const scaleX = image.width / box.width;
    const scaleY = image.height / box.height;
    const exclude = await this.globe.panelExclusion(box, scaleX, scaleY);
    return countMarkers(image, color, exclude);
  }

  private async canvasBox(): Promise<{ x: number; y: number; width: number; height: number }> {
    const box = await this.globe.canvas.boundingBox();
    if (!box) throw new Error("canvas has no bounding box");
    return box;
  }

  // Park the cursor over the control panel so no hover highlight sits on the globe
  // (a stray highlight sphere would skew the marker count).
  private async parkPointer(): Promise<void> {
    await this.page.mouse.move(20, 20);
  }

  private async settle(): Promise<void> {
    await this.page.waitForTimeout(scaleTimeout(500));
  }
}
