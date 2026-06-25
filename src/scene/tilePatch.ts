import * as THREE from "three";
import type ThreeGlobe from "three-globe";
import { GLOBE_RADIUS, METERS_TO_UNITS } from "./enuFrame";

/**
 * Pure slippy-map (Web Mercator XYZ) helpers for laying a bounded *patch* of basemap tiles onto
 * the globe ourselves, rather than streaming them through three-globe's altitude-driven tile
 * engine. Used by `SceneBasemapPatches` for both the dark cone patch and the light field patch:
 * `patchTiles` enumerates the fixed block of tiles a scene state needs, and `tileGeometry` builds
 * each tile's quad from its corner lat/lngs via the globe's own `getCoords`, so tiles sit flush
 * on the sphere and seam together exactly. No React/atoms — mirrors `enuFrame`/`coneModel`.
 */

export type Tile = { x: number; y: number };

/** Convert a lift in metres to the altitude fraction `getCoords` expects (globe radius == Earth
 * radius), so a patch sits just above the engine basemap. */
export function liftAlt(liftM: number): number {
  return (liftM * METERS_TO_UNITS) / GLOBE_RADIUS;
}

/** Slippy-map tile column for a longitude at zoom `z`. */
function lngToTileX(lng: number, z: number): number {
  return Math.floor(((lng + 180) / 360) * 2 ** z);
}

/** Slippy-map tile row for a latitude at zoom `z`. */
function latToTileY(lat: number, z: number): number {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
}

/** West edge longitude of tile column `x` at zoom `z`. */
function tileXToLng(x: number, z: number): number {
  return (x / 2 ** z) * 360 - 180;
}

/** North edge latitude of tile row `y` at zoom `z` (Web Mercator inverse). */
function tileYToLat(y: number, z: number): number {
  const k = Math.PI * (1 - (2 * y) / 2 ** z);
  return (Math.atan(Math.sinh(k)) * 180) / Math.PI;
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

/** A single tile quad placed on the globe by its four corner lat/lngs, lifted `alt` above the
 * surface and UV-mapped so the tile image is upright (its (0,0) is the north-west corner; three
 * samples (0,0) bottom-left). */
export function tileGeometry(
  globe: ThreeGlobe,
  { x, y }: Tile,
  level: number,
  alt: number,
): THREE.BufferGeometry {
  const lngW = tileXToLng(x, level);
  const lngE = tileXToLng(x + 1, level);
  const latN = tileYToLat(y, level);
  const latS = tileYToLat(y + 1, level);
  const corner = (lat: number, lng: number): [number, number, number] => {
    const c = globe.getCoords(lat, lng, alt);
    return [c.x, c.y, c.z];
  };
  const nw = corner(latN, lngW);
  const ne = corner(latN, lngE);
  const sw = corner(latS, lngW);
  const se = corner(latS, lngE);
  // Two triangles, wound CCW seen from above so face normals point outward (lit correctly).
  const geom = new THREE.BufferGeometry();
  geom.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array([...sw, ...se, ...ne, ...sw, ...ne, ...nw]), 3),
  );
  geom.setAttribute(
    "uv",
    new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), 2),
  );
  geom.computeVertexNormals();
  return geom;
}
