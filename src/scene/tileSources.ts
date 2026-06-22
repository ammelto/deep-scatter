/**
 * Tile sources for three-globe's built-in tile engine. The engine calls a tile
 * function with a slippy-map coordinate `(x, y, l)` and expects an image URL.
 *
 * We blend two providers by zoom level: ESRI World Imagery (satellite) for the
 * wide, zoomed-out view, and Stadia Maps' "Stamen Terrain" (topographic relief)
 * once you zoom in. Because the engine only requests low levels when far and high
 * levels when close, branching on the level `l` switches providers exactly as the
 * camera descends — seamlessly, per tile, with no reload at the boundary.
 *
 * Stadia needs an API key. The terrain tiles are requested from our own backend
 * (`/api/tiles/terrain/...`, proxied to the Python service), which appends
 * STADIA_KEY server-side AND caches each tile in Postgres + S3 so Stadia is hit
 * at most once per tile across all users. `setActiveTileSite` tags requests during
 * a fly-to so the service can link cached tiles to the impact site. Both providers
 * require attribution — see `ControlsPanel`.
 */

/** Satellite imagery. ESRI's path order is `{level}/{y}/{x}` (row before column). */
function esriImagery(x: number, y: number, l: number): string {
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${String(l)}/${String(y)}/${String(x)}`;
}

// The impact site the camera is currently flying to, if any. Threaded onto terrain
// tile requests as `?site=` so the backend can record which site a tile belongs to
// (the tile engine itself has no concept of sites). Set by `LandingPoints` on click,
// cleared by `cameraFlySystem` on arrival.
let activeTileSite: string | null = null;

/** Tag terrain tile requests with the impact site being approached (or clear it). */
export function setActiveTileSite(id: string | null): void {
  activeTileSite = id;
}

/**
 * Topographic terrain (Stadia "Stamen Terrain"), requested from our cached backend
 * route so the STADIA_KEY stays server-side and tiles are stored after first fetch.
 * Path order is `{level}/{x}/{y}`.
 */
function terrainTiles(x: number, y: number, l: number): string {
  const url = `/api/tiles/terrain/${String(l)}/${String(x)}/${String(y)}.png`;
  return activeTileSite ? `${url}?site=${encodeURIComponent(activeTileSite)}` : url;
}

/**
 * Tile levels at/above this come from the terrain map; everything below stays on
 * satellite imagery. Roughly the regional→local boundary — tune to taste.
 */
const TERRAIN_FROM_LEVEL = 10;

/** Satellite when zoomed out, Stadia terrain (topographic) when zoomed in. */
export function hybridTiles(x: number, y: number, l: number): string {
  return l >= TERRAIN_FROM_LEVEL ? terrainTiles(x, y, l) : esriImagery(x, y, l);
}

/** Deepest tile level the engine will request (Stadia Stamen Terrain reaches 18). */
export const TILE_MAX_LEVEL = 18;
