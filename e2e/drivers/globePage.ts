import type { Page, Locator } from "@playwright/test";
import { scaleTimeout } from "../utils/timeouts";
import { panelExclusionRect, type Box, type PixelRect } from "../utils/screenshotPixels";

/** One cell of the predicted strewn-field heatmap: `[e_m, n_m, prob]` in the site ENU frame. */
export type HeatmapCell = [number, number, number];

/** The (fast) site-geometry payload the globe fetches when a scene starts, narrowed to the
 * fields this journey asserts: the recovery verdict and whether a cone was resolved. */
export type SiteGeometryResponse = {
  name: string;
  recoverable?: boolean | null;
  cone?: unknown;
};

/** The predicted heatmap payload from the dedicated `/heatmap` endpoint. */
export type HeatmapResponse = {
  grid: number;
  cell_m: number;
  cells: HeatmapCell[];
  peak?: HeatmapCell | null;
};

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

  /** The left overlay drawer (search/filter/table). Its footprint masks marker scans. */
  get panel(): Locator {
    return this.page.locator(".panel");
  }

  /**
   * Decoded-pixel exclusion rect for the overlay panel, measured from its live DOM box
   * (not hardcoded) so marker scans never mistake panel chrome — e.g. the amber metbull
   * count badge — for a globe marker, whatever size the panel is. `canvasBox` is the
   * canvas bounding box; `scale{X,Y}` map its CSS px to the screenshot's decoded pixels.
   */
  async panelExclusion(canvasBox: Box, scaleX: number, scaleY: number): Promise<PixelRect> {
    const panelBox = await this.panel.boundingBox();
    if (!panelBox) throw new Error("panel has no bounding box");
    return panelExclusionRect(panelBox, canvasBox, scaleX, scaleY);
  }

  /** The NASA landings count badge — present once landings have loaded (on the
   * "NASA" source chip). */
  get landingsCount(): Locator {
    return this.page.locator(".panel__count--landings");
  }

  /** The "Has strewnfield" filter checkbox. */
  get strewnfieldFilter(): Locator {
    return this.page.getByRole("checkbox", { name: "Has strewnfield" });
  }

  /** The "NASA" source filter chip — narrows the table + globe to NASA landings. */
  get nasaFilter(): Locator {
    return this.page.getByRole("checkbox", { name: "NASA" });
  }

  /** The "Met Bull" source filter chip — narrows the table + globe to metbull falls. */
  get metbullFilter(): Locator {
    return this.page.getByRole("checkbox", { name: "Met Bull" });
  }

  /** The metbull count badge — present once the metbull sites have loaded (on the
   * "Met Bull" source chip, independent of the filter state). */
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

  /** The properties panel for the active scene — present once a site is flown into. */
  get propertiesPanel(): Locator {
    return this.page.getByTestId("properties-panel");
  }

  /** The properties-panel heading, which shows the selected site's name. */
  get propertiesTitle(): Locator {
    return this.page.locator(".props__title");
  }

  /** The "mass too small to recover" warning — shown only for below-threshold sites. */
  get recoverabilityWarning(): Locator {
    return this.page.getByTestId("recoverability-warning");
  }

  /** The predicted-heatmap status line (predicting… / shown / unavailable). */
  get heatmapStatus(): Locator {
    return this.page.getByTestId("heatmap-status");
  }

  /**
   * Wait for the live `/api/site-geometry/{name}` round-trip (browser → Bun proxy →
   * FastAPI → back) for a specific site and return its parsed body — the fast scene
   * response (cone + recovery verdict, no heatmap). Excludes the separate `/heatmap`
   * sub-route. Start it *before* clicking the site so a fast response isn't missed.
   */
  async waitForSiteGeometry(name: string): Promise<SiteGeometryResponse> {
    const response = await this.page.waitForResponse(
      (res) =>
        res.request().method() === "GET" &&
        decodeURIComponent(res.url()).endsWith(`/api/site-geometry/${name}`),
      { timeout: scaleTimeout(60_000) },
    );
    if (!response.ok()) {
      throw new Error(
        `/api/site-geometry for ${name} responded ${String(response.status())} ${response.statusText()}`,
      );
    }
    return (await response.json()) as SiteGeometryResponse;
  }

  /**
   * Wait for the live `/api/site-geometry/{name}/heatmap` round-trip (browser → Bun proxy
   * → FastAPI → inference Space → back) and return the parsed heatmap. This is the
   * end-to-end signal that the prediction reached the client. The Space can cold-start, so
   * the window is generous. Start it *before* triggering the scene so a response isn't
   * missed.
   */
  async waitForSiteHeatmap(name: string): Promise<HeatmapResponse> {
    const response = await this.page.waitForResponse(
      (res) =>
        res.request().method() === "GET" &&
        decodeURIComponent(res.url()).endsWith(`/api/site-geometry/${name}/heatmap`),
      { timeout: scaleTimeout(150_000) },
    );
    if (!response.ok()) {
      throw new Error(
        `/api/site-geometry/${name}/heatmap responded ${String(response.status())} ${response.statusText()}`,
      );
    }
    return (await response.json()) as HeatmapResponse;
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
   * Wait for a satellite-tile round-trip (browser → Bun proxy → FastAPI → Stadia → back)
   * to succeed — the end-to-end signal that the street/POI basemap actually reached the
   * view. Optionally require a minimum web-mercator zoom `z` (the path is
   * `/api/tiles/{style}/{z}/{x}/{y}.png`), so a caller can insist on *street-level* tiles
   * rather than the coarse globe ones. Needs `STADIA_KEY` on the service.
   */
  async waitForTile(minZoom = 0): Promise<void> {
    const response = await this.page.waitForResponse(
      (res) => {
        const match = /\/api\/tiles\/[^/]+\/(\d+)\//.exec(res.url());
        return (
          match !== null &&
          res.request().method() === "GET" &&
          res.ok() &&
          Number(match[1]) >= minZoom
        );
      },
      { timeout: scaleTimeout(60_000) },
    );
    if (!response.ok()) {
      throw new Error(
        `tile request responded ${String(response.status())} ${response.statusText()}`,
      );
    }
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
