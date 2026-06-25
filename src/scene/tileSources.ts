/**
 * Tile sources for three-globe's built-in tile engine. The engine calls a tile
 * function with a slippy-map coordinate `(x, y, l)` and expects an image URL.
 *
 * We blend providers by zoom level, and pick the basemap *style* by scene phase. ESRI
 * World Imagery (satellite) covers the wide, zoomed-out view; once you zoom in (or fly into
 * a site) we switch to a Stadia street/POI basemap. Two Stadia styles are used:
 *   - the cone fly-in view uses "Alidade Smooth Dark" (a dark basemap that frames the
 *     glowing uncertainty cone), and
 *   - the top-down heatmap field view uses "Alidade Smooth" (a light, high-contrast
 *     basemap served at @2x) so the streets stay readable under the warm heatmap overlay.
 *
 * Because the engine only requests low levels when far and high levels when close, branching
 * on the level `l` switches satellite→basemap exactly as the camera descends — seamlessly,
 * per tile, with no reload at the boundary. The cone→field camera re-frame (oblique-low →
 * top-down) requests a fresh tile set, so the field view streams in as the light style.
 *
 * One exception: while a fly-in scene is active the camera is parked over a single site, but
 * the engine still loads low-level tiles for the far side of the globe that swings past as
 * you rotate. Those low levels would otherwise render satellite imagery and clash with the
 * basemap deep-zoom tiles, so during a scene we serve the basemap at *every* level — the
 * whole globe matches stylistically without loading high detail everywhere. See `hybridTiles`.
 *
 * Stadia needs an API key. Basemap tiles are requested from our own backend
 * (`/api/tiles/{style}/...`, proxied to the Python service), which appends STADIA_KEY
 * server-side AND caches each tile in Postgres + S3 so Stadia is hit at most once per tile
 * across all users. `setActiveTileSite` tags requests during a fly-to so the service can
 * link cached tiles to the impact site. Both providers require attribution — see `SiteTable`.
 */

import { store } from "../state/store";
import { flySceneAtom } from "../state/atoms";

/** Satellite imagery. ESRI's path order is `{level}/{y}/{x}` (row before column). */
function esriImagery(x: number, y: number, l: number): string {
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${String(l)}/${String(y)}/${String(x)}`;
}

// The impact site the camera is currently flying to, if any. Threaded onto basemap tile
// requests as `?site=` so the backend can record which site a tile belongs to (the tile
// engine itself has no concept of sites). Set when a fly-in scene starts (`flyToSite`),
// cleared by `cameraFlySystem` on exit.
let activeTileSite: string | null = null;

/** Tag basemap tile requests with the impact site being approached (or clear it). */
export function setActiveTileSite(id: string | null): void {
  activeTileSite = id;
}

/** Which Stadia basemap style a tile request should use. */
type BasemapStyle = "dark" | "light";

/**
 * Stadia basemap tile, requested from our cached backend route so the STADIA_KEY stays
 * server-side and tiles are stored after first fetch. Path order is `{level}/{x}/{y}`.
 */
function basemapTiles(style: BasemapStyle, x: number, y: number, l: number): string {
  const url = `/api/tiles/${style}/${String(l)}/${String(x)}/${String(y)}.png`;
  return activeTileSite ? `${url}?site=${encodeURIComponent(activeTileSite)}` : url;
}

/**
 * Tile levels at/above this come from the Stadia basemap; everything below stays on
 * satellite imagery. Roughly the regional→local boundary — tune to taste.
 */
const BASEMAP_FROM_LEVEL = 10;

/**
 * Satellite when zoomed out, Stadia basemap when zoomed in. The basemap *style* tracks the
 * scene phase: the top-down heatmap field view uses the light, high-contrast basemap so the
 * map reads under the overlay; every other state (cone fly-in, plain zoom) uses the dark
 * basemap. During a fly-in scene the whole globe uses the basemap (every level) so the far
 * side matches the deep zoom; otherwise the level threshold drives the satellite→basemap switch.
 */
export function hybridTiles(x: number, y: number, l: number): string {
  const scene = store.get(flySceneAtom);
  const style: BasemapStyle = scene?.phase === "field" ? "light" : "dark";
  if (scene !== null) return basemapTiles(style, x, y, l);
  return l >= BASEMAP_FROM_LEVEL ? basemapTiles(style, x, y, l) : esriImagery(x, y, l);
}

/** Deepest tile level the engine will request (Stadia Alidade Smooth styles reach 20). */
export const TILE_MAX_LEVEL = 20;
