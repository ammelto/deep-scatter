import type { Locator, Page } from "@playwright/test";
import { scaleTimeout } from "../utils/timeouts";
import { changedFraction, decodePng, type DecodedImage } from "../utils/screenshotPixels";
import { GlobePage } from "./globePage";
import { SETTLE_MAX_CHANGED_FRACTION, TOOLTIP_WAIT_MS } from "./landingInteractionConstants";

/** Canvas capture, pointer parking, and frame-stability helpers for landing interaction specs. */
export class LandingCanvasSession {
  constructor(
    readonly page: Page,
    readonly globe: GlobePage,
    private readonly tooltip: Locator,
  ) {}

  async captureCanvas(): Promise<DecodedImage> {
    const box = await this.canvasBox();
    const buffer = await this.page.screenshot({
      clip: { x: box.x, y: box.y, width: box.width, height: box.height },
    });
    return decodePng(buffer);
  }

  async canvasBox(): Promise<{ x: number; y: number; width: number; height: number }> {
    const box = await this.globe.canvas.boundingBox();
    if (!box) throw new Error("canvas has no bounding box");
    return box;
  }

  async waitForCanvasStable(): Promise<void> {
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

  async settle(): Promise<void> {
    await this.page.waitForTimeout(scaleTimeout(500));
  }

  async parkPointer(): Promise<void> {
    await this.page.mouse.move(20, 20);
    await this.tooltip.waitFor({ state: "hidden", timeout: scaleTimeout(TOOLTIP_WAIT_MS) });
  }

  async hoveredSiteName(): Promise<string | null> {
    return this.page.locator(".tooltip__name").textContent();
  }

  async tooltipAppeared(): Promise<boolean> {
    try {
      await this.tooltip.waitFor({ state: "visible", timeout: scaleTimeout(TOOLTIP_WAIT_MS) });
      return true;
    } catch {
      return false;
    }
  }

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

  async wheel(deltaY: number): Promise<void> {
    const box = await this.canvasBox();
    await this.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await this.page.mouse.wheel(0, deltaY);
    await this.settle();
  }
}
