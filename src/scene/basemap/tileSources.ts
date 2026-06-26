/**
 * Tile sources for three-globe's built-in tile engine. The engine calls a tile
 * function with a slippy-map coordinate `(x, y, l)` and expects an image URL.
 *
 * We blend providers by zoom level: ESRI World Imagery (satellite) covers the wide,
 * zoomed-out view; once you zoom in (or fly into a site) we switch to the Stadia "Alidade
 * Smooth Dark" basemap (a dark street/POI map that frames the glowing overlays). A single
 * basemap style is used everywhere now — both the cone fly-in and the top-down strewn-field
 * view stream the same dark tiles, sharpening with the camera through the normal level-of-
 * detail the rest of the app uses.
 *
 * Because the engine only requests low levels when far and high levels when close, branching
 * on the level `l` switches satellite→basemap exactly as the camera descends — seamlessly,
 * per tile, with no reload at the boundary.
 *
 * One exception: while a fly-in scene is active the camera is parked over a single site, but
 * the engine still loads low-level tiles for the far side of the globe that swings past as
 * you rotate. Those low levels would otherwise render satellite imagery and clash with the
 * basemap deep-zoom tiles, so during a scene we serve the basemap at *every* level — the
 * whole globe matches stylistically without loading high detail everywhere. See `hybridTiles`.
 *
 * Stadia needs an API key. Basemap tiles are requested from our own backend
 * (`/api/tiles/dark/...`, proxied to the Python service), which appends STADIA_KEY
 * server-side AND caches each tile in Postgres + S3 so Stadia is hit at most once per tile
 * across all users. `setActiveTileSite` tags requests during a fly-to so the service can
 * link cached tiles to the impact site. Both providers require attribution — see `SiteTable`.
 */

import { store } from "../../state/store";
import { flySceneAtom } from "../../state/atoms";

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

/**
 * The cached backend basemap-tile URL (Path order `{level}/{x}/{y}`), so the STADIA_KEY stays
 * server-side and tiles are stored after first fetch. Tagged with the impact site so the
 * backend links the tile to it; `siteId` defaults to the site the current fly-to is tagging,
 * but `SceneTilePreloader` passes the active site explicitly when warming the deep tiles.
 */
export function basemapTileUrl(
  x: number,
  y: number,
  l: number,
  siteId: string | null = activeTileSite,
): string {
  const url = `/api/tiles/dark/${String(l)}/${String(x)}/${String(y)}.png`;
  return siteId ? `${url}?site=${encodeURIComponent(siteId)}` : url;
}

/**
 * Tile levels at/above this come from the Stadia basemap; everything below stays on
 * satellite imagery. Roughly the regional→local boundary — tune to taste.
 */
const BASEMAP_FROM_LEVEL = 10;

/**
 * Satellite when zoomed out, Stadia dark basemap when zoomed in. During a fly-in scene the
 * whole globe uses the basemap (every level) so the far side matches the deep zoom; otherwise
 * the level threshold drives the satellite→basemap switch.
 */
export function hybridTiles(x: number, y: number, l: number): string {
  const scene = store.get(flySceneAtom);
  if (scene !== null) return basemapTileUrl(x, y, l);
  return l >= BASEMAP_FROM_LEVEL ? basemapTileUrl(x, y, l) : esriImagery(x, y, l);
}

/** Deepest tile level the engine will request (Stadia Alidade Smooth Dark reaches 20). */
export const TILE_MAX_LEVEL = 20;
