/**
 * Tile sources for three-globe's built-in tile engine. The engine calls a tile
 * function with a slippy-map coordinate `(x, y, l)` and expects an image URL.
 *
 * We blend two providers by zoom level: ESRI World Imagery (satellite) for the
 * wide, zoomed-out view, and Stadia Maps' "Alidade Smooth Dark" (a dark basemap)
 * once you zoom in. Because the engine only requests low levels when far and high
 * levels when close, branching on the level `l` switches providers exactly as the
 * camera descends — seamlessly, per tile, with no reload at the boundary.
 *
 * One exception: while a fly-in scene is active the camera is parked over a single
 * site, but the engine still loads low-level tiles for the far side of the globe
 * that swings past as you rotate. Those low levels would otherwise render satellite
 * imagery and clash with the dark deep-zoom tiles, so during a scene we serve the
 * dark basemap at *every* level — the whole globe matches stylistically without
 * loading high detail everywhere. See `hybridTiles`.
 *
 * Stadia needs an API key. The dark tiles are requested from our own backend
 * (`/api/tiles/dark/...`, proxied to the Python service), which appends
 * STADIA_KEY server-side AND caches each tile in Postgres + S3 so Stadia is hit
 * at most once per tile across all users. `setActiveTileSite` tags requests during
 * a fly-to so the service can link cached tiles to the impact site. Both providers
 * require attribution — see `ControlsPanel`.
 */

import { store } from "../state/store";
import { flySceneAtom } from "../state/atoms";

/** Satellite imagery. ESRI's path order is `{level}/{y}/{x}` (row before column). */
function esriImagery(x: number, y: number, l: number): string {
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${String(l)}/${String(y)}/${String(x)}`;
}

// The impact site the camera is currently flying to, if any. Threaded onto dark
// tile requests as `?site=` so the backend can record which site a tile belongs to
// (the tile engine itself has no concept of sites). Set when a fly-in scene starts
// (`flyToSite`), cleared by `cameraFlySystem` on exit.
let activeTileSite: string | null = null;

/** Tag dark-basemap tile requests with the impact site being approached (or clear it). */
export function setActiveTileSite(id: string | null): void {
  activeTileSite = id;
}

/**
 * Dark basemap (Stadia "Alidade Smooth Dark"), requested from our cached backend
 * route so the STADIA_KEY stays server-side and tiles are stored after first fetch.
 * Path order is `{level}/{x}/{y}`.
 */
function darkTiles(x: number, y: number, l: number): string {
  const url = `/api/tiles/dark/${String(l)}/${String(x)}/${String(y)}.png`;
  return activeTileSite ? `${url}?site=${encodeURIComponent(activeTileSite)}` : url;
}

/**
 * Tile levels at/above this come from the dark basemap; everything below stays on
 * satellite imagery. Roughly the regional→local boundary — tune to taste.
 */
const DARK_FROM_LEVEL = 10;

/**
 * Satellite when zoomed out, Stadia dark basemap when zoomed in. During a fly-in
 * scene the whole globe goes dark (every level) so the far side matches the deep
 * zoom; otherwise the level threshold drives the satellite→dark switch.
 */
export function hybridTiles(x: number, y: number, l: number): string {
  const inScene = store.get(flySceneAtom) !== null;
  if (inScene) return darkTiles(x, y, l);
  return l >= DARK_FROM_LEVEL ? darkTiles(x, y, l) : esriImagery(x, y, l);
}

/** Deepest tile level the engine will request (Stadia Alidade Smooth Dark reaches 20). */
export const TILE_MAX_LEVEL = 20;
