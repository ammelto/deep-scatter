import { test } from "@playwright/test";
import { decodePng } from "../../utils/screenshotPixels";

// THROWAWAY smoke for the Tier-2 field sanity-check view. Delete after.
test.setTimeout(90_000);

const isAmber = (r: number, g: number, b: number) =>
  r >= 200 && g >= 120 && g <= 215 && b <= 130 && r - b >= 90;

test("tier-2 field sanity view", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/?tiles=off", { waitUntil: "domcontentloaded" });
  await page.locator("canvas").waitFor({ state: "visible", timeout: 30_000 });
  await page.locator(".panel__count--metbull").waitFor({ state: "visible", timeout: 20_000 });
  await page.getByRole("checkbox", { name: "Met Bull sites" }).check();
  await page.mouse.move(20, 20);
  await page.waitForTimeout(800);

  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("no canvas box");
  const shot = decodePng(await page.screenshot({ clip: box }));
  const sx = shot.width / box.width;
  const sy = shot.height / box.height;
  const cx = shot.width / 2;
  const cy = shot.height / 2;
  const panelR = 380 * sx;
  const panelB = 520 * sy;
  let best: { x: number; y: number; d: number } | null = null;
  for (let y = 0; y < shot.height; y += 2) {
    for (let x = 0; x < shot.width; x += 2) {
      if (x < panelR && y < panelB) continue;
      const o = (y * shot.width + x) * 4;
      if (!isAmber(shot.data[o], shot.data[o + 1], shot.data[o + 2])) continue;
      const d = Math.hypot(x - cx, y - cy);
      if (!best || d < best.d) best = { x, y, d };
    }
  }
  if (!best) throw new Error("no amber metbull disc found");

  await page.mouse.click(box.x + best.x / sx, box.y + best.y / sy);
  await page.locator(".stepper__next").waitFor({ state: "visible", timeout: 5_000 });
  // Stay in the top-down zoom phase (best for azimuth alignment); let geometry load.
  await page.waitForTimeout(2_500);
  await page.screenshot({ path: "/tmp/tier2_topdown.png" });

  // Also the tilted view.
  await page.locator(".stepper__next").click();
  await page.waitForTimeout(2_500);
  await page.screenshot({ path: "/tmp/tier2_tilt.png" });
});
