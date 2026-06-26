/**
 * Pure slippy-map (Web Mercator XYZ) helpers for enumerating a bounded *block* of basemap tiles
 * around a point. Used by `SceneTilePreloader` to list the deep tiles to warm before the strewn-
 * field view opens. No React/atoms — mirrors `enuFrame`/`coneModel`.
 */

export type Tile = { x: number; y: number };

/** Slippy-map tile column for a longitude at zoom `z`. */
function lngToTileX(lng: number, z: number): number {
  return Math.floor(((lng + 180) / 360) * 2 ** z);
}

/** Slippy-map tile row for a latitude at zoom `z`. */
function latToTileY(lat: number, z: number): number {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
}

/** The `(2*radius+1)²` block of tiles centred on `(lat, lng)` at zoom `level` (longitude wraps,
 * rows past the poles are dropped). */
export function patchTiles(lat: number, lng: number, level: number, radius: number): Tile[] {
  const span = 2 ** level;
  const cx = lngToTileX(lng, level);
  const cy = latToTileY(lat, level);
  const out: Tile[] = [];
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dy = -radius; dy <= radius; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= span) continue;
      out.push({ x: (((cx + dx) % span) + span) % span, y });
    }
  }
  return out;
}
