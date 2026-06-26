import type { Page } from "@playwright/test";
import { scaleTimeout } from "../utils/timeouts";
import type { HeatmapResponse } from "./globePage";
import { TILE_STALL_MS } from "./landingInteractionConstants";

export async function suppressSiteHeatmapOverlay(page: Page): Promise<void> {
  await page.route(/\/api\/site-geometry\/[^/]+\/heatmap(\?.*)?$/, async (route) => {
    await route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ detail: "heatmap suppressed for e2e" }),
    });
  });
}

export async function stubSiteHeatmap(page: Page, payload: HeatmapResponse): Promise<void> {
  await page.route(/\/api\/site-geometry\/[^/]+\/heatmap(\?.*)?$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(payload),
    });
  });
}

export async function stallSceneTiles(page: Page): Promise<void> {
  const onePixelPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  );
  await page.route("**/api/tiles/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, scaleTimeout(TILE_STALL_MS)));
    try {
      await route.fulfill({ status: 200, contentType: "image/png", body: onePixelPng });
    } catch {
      // The page/context closed before the hold elapsed — nothing left to answer.
    }
  });
}
