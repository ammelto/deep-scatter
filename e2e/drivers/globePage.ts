import type { Page, Locator } from "@playwright/test";
import { scaleTimeout } from "../utils/timeouts";

/**
 * Page-object driver for the globe app. Drivers are the web-app analog of
 * oracle's substrate-agnostic scenario builders: a spec describes *what the user
 * does* in product terms, and the driver owns *how* (selectors, waits, routes).
 * Keep selector knowledge here so specs stay readable and refactors stay local.
 */
export class GlobePage {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  /** The control-panel title — proof the React/UI overlay mounted. */
  get title(): Locator {
    return this.page.locator(".panel__title");
  }

  /** The R3F <canvas> — proof the Three.js scene mounted. */
  get canvas(): Locator {
    return this.page.locator("canvas");
  }

  /** The landings count badge — only present once landings have loaded. */
  get landingsCount(): Locator {
    return this.page.locator(".panel__count");
  }

  /** Load the app and wait for the document to settle. */
  async goto(): Promise<void> {
    await this.page.goto("/", { waitUntil: "domcontentloaded" });
  }

  /**
   * Wait for the live `/api/landings` round-trip (browser → Bun proxy → FastAPI
   * → NASA → back) and return the parsed count. This is the end-to-end signal
   * that the whole stack is wired correctly, not just that the SPA rendered.
   */
  async waitForLandings(): Promise<number> {
    const response = await this.page.waitForResponse(
      (res) => res.url().includes("/api/landings") && res.request().method() === "GET",
      { timeout: scaleTimeout(60_000) },
    );
    if (!response.ok()) {
      throw new Error(
        `/api/landings responded ${String(response.status())} ${response.statusText()}`,
      );
    }
    const body = (await response.json()) as { count: number };
    return body.count;
  }
}
