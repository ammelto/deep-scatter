import * as THREE from "three";
import { CONE_THETA_MAX_DEG, CONE_THETA_MIN_DEG } from "./coneModel";
import { flightDir, type Frame } from "../camera/enuFrame";

/**
 * The 3D trajectory wedge: the bundle of entry rays the meteor could have arrived
 * along, anchored at the apex. The flat ground sector (azimuth α ± Δ) is expanded in
 * Z across the entry-elevation prior [θ_min, θ_max], so the solid angle of all
 * possible flight paths reads as a volume rising off the ground rather than a ground
 * fan. Used by `SiteConeWedge` for both wedge kinds it draws — a NASA site's
 * best-guess cone and a metbull site's resolved field — so the two read as the same shape.
 *
 * Returns the boundary surfaces (`volume`), the wireframe `edges` that outline it, and
 * the outer rim points (`outer`) so a caller can frame the raised shape.
 */

// Entry-elevation range the wedge sweeps through in Z. Same prior the fallback
// `UncertaintyCone` draws (θ_min shallow … θ_max steep), so per-site wedge and prior
// cone read as the same elevation spread.
export const WEDGE_THETA_MIN_DEG = CONE_THETA_MIN_DEG;
export const WEDGE_THETA_MAX_DEG = CONE_THETA_MAX_DEG;
const WEDGE_EL_SEGMENTS = 16;

export function trajectoryWedge(
  frame: Frame,
  apex: THREE.Vector3,
  azimuthDeg: number,
  azHalfDeg: number,
  radius: number,
) {
  const azSeg = Math.max(2, Math.ceil(azHalfDeg)); // ~2° of azimuth per step
  const elSeg = WEDGE_EL_SEGMENTS;

  // Grid of ray tips at slant `radius` from the apex: columns sweep azimuth
  // α ± Δ, rows sweep elevation θ_min … θ_max.
  const grid: THREE.Vector3[][] = [];
  for (let i = 0; i <= azSeg; i++) {
    const a = azimuthDeg - azHalfDeg + (2 * azHalfDeg * i) / azSeg;
    const col: THREE.Vector3[] = [];
    for (let j = 0; j <= elSeg; j++) {
      const th = WEDGE_THETA_MIN_DEG + ((WEDGE_THETA_MAX_DEG - WEDGE_THETA_MIN_DEG) * j) / elSeg;
      col.push(apex.clone().addScaledVector(flightDir(frame, a, th), radius));
    }
    grid.push(col);
  }

  const tris: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) =>
    tris.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  // Outer curved patch (the "sky window" the rays sweep across).
  for (let i = 0; i < azSeg; i++) {
    for (let j = 0; j < elSeg; j++) {
      tri(grid[i][j], grid[i + 1][j], grid[i + 1][j + 1]);
      tri(grid[i][j], grid[i + 1][j + 1], grid[i][j + 1]);
    }
  }
  // Azimuth side walls (α ± Δ): apex fans up the elevation edges.
  for (let j = 0; j < elSeg; j++) {
    tri(apex, grid[0][j], grid[0][j + 1]);
    tri(apex, grid[azSeg][j + 1], grid[azSeg][j]);
  }
  // Elevation end caps (θ_min floor, θ_max roof): apex fans across the azimuth edges.
  for (let i = 0; i < azSeg; i++) {
    tri(apex, grid[i + 1][0], grid[i][0]);
    tri(apex, grid[i][elSeg], grid[i + 1][elSeg]);
  }
  const volume = new THREE.BufferGeometry();
  volume.setAttribute("position", new THREE.Float32BufferAttribute(tris, 3));

  // Wireframe: the four apex→corner rays plus the outer rim arcs.
  const seg: number[] = [];
  const link = (a: THREE.Vector3, b: THREE.Vector3) => seg.push(a.x, a.y, a.z, b.x, b.y, b.z);
  for (const c of [grid[0][0], grid[azSeg][0], grid[0][elSeg], grid[azSeg][elSeg]]) {
    link(apex, c);
  }
  for (let i = 0; i < azSeg; i++) {
    link(grid[i][0], grid[i + 1][0]); // θ_min rim arc
    link(grid[i][elSeg], grid[i + 1][elSeg]); // θ_max rim arc
  }
  for (let j = 0; j < elSeg; j++) {
    link(grid[0][j], grid[0][j + 1]); // α−Δ side arc
    link(grid[azSeg][j], grid[azSeg][j + 1]); // α+Δ side arc
  }
  const edges = new THREE.BufferGeometry();
  edges.setAttribute("position", new THREE.Float32BufferAttribute(seg, 3));

  return { volume, edges, outer: grid.flat() };
}
