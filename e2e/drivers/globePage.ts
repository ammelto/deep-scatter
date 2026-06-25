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
    return this.page.locator(".panel__count--landings");
  }

  /** The "Has strewnfield" filter checkbox. */
  get strewnfieldFilter(): Locator {
    return this.page.getByRole("checkbox", { name: "Has strewnfield" });
  }

  /** The "Landings" toggle — shows/hides the NASA landing-points layer. */
  get landingsToggle(): Locator {
    return this.page.getByRole("checkbox", { name: "Landings" });
  }

  /** The "Met Bull sites" toggle — shows/hides the Meteoritical Bulletin layer. */
  get metbullToggle(): Locator {
    return this.page.getByRole("checkbox", { name: "Met Bull sites" });
  }

  /** The metbull count badge — present once the metbull sites have loaded
   * (independent of the toggle). */
  get metbullCount(): Locator {
    return this.page.locator(".panel__count--metbull");
  }

  /** The impact-site search box at the top of the panel. */
  get siteSearch(): Locator {
    return this.page.getByPlaceholder("Search impact sites");
  }

  /** A clickable site row in the search list, found by its name. */
  siteRow(name: string): Locator {
    return this.page.locator(".panel__site", { hasText: name });
  }

  /** The strewnfield count badge beside the filter — present when any landing
   * carries a mapped strewn field. */
  get strewnfieldCount(): Locator {
    return this.page.locator(".panel__count--strewnfield");
  }

  /**
   * Load the app and wait for the document to settle. `search` appends a query
   * string (e.g. `?tiles=off`, the dev/e2e flag that disables the satellite
   * tiles so pixel comparisons stay deterministic — see `tilesEnabledAtom`).
   */
  async goto(search = ""): Promise<void> {
    await this.page.goto(`/${search}`, { waitUntil: "domcontentloaded" });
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

  /**
   * Wait for the live `/api/metbull-sites` round-trip (browser → Bun proxy →
   * FastAPI → committed snapshot) and return the parsed count. The metbull layer's
   * end-to-end signal, mirroring {@link waitForLandings}.
   */
  async waitForMetbullSites(): Promise<number> {
    const response = await this.page.waitForResponse(
      (res) => res.url().includes("/api/metbull-sites") && res.request().method() === "GET",
      { timeout: scaleTimeout(60_000) },
    );
    if (!response.ok()) {
      throw new Error(
        `/api/metbull-sites responded ${String(response.status())} ${response.statusText()}`,
      );
    }
    const body = (await response.json()) as { count: number };
    return body.count;
  }
}
