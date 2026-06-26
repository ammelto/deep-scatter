import type { PerspectiveCamera } from "three";
import type { Heatmap } from "../../api/siteGeometry";
import { GLOBE_RADIUS, METERS_TO_UNITS } from "./enuFrame";

/**
 * Geometry of the top-down strewn-field view: how big the predicted field is, how the camera
 * frames it, and which basemap tiles cover it. The guiding rule is *fit-to-view the probability
 * distribution* — the patch of ground that actually has a non-zero chance of holding a meteorite —
 * not the full 120 km grid the model could in principle emit. Pure math, shared by the camera
 * (`cameraFlySystem`), the heatmap overlay (`StrewnHeatmap`), and the tile preloader
 * (`SceneTilePreloader`).
 */

/** Inference grid half-width when no heatmap is loaded yet (model/inference/training/config.py). */
export const FIELD_HALF_M = 60_000;
export const FIELD_EXTENT_M = 2 * FIELD_HALF_M;

/** Grow the square grid to the circle that encloses it (StrewnHeatmap loading disc). */
export const FIELD_ENCLOSE_FACTOR = Math.SQRT2 * 1.06;

/** Fraction of the viewport the framed field occupies; 0.6 → 20% margin on every side. */
export const FIELD_VIEWPORT_FILL = 0.6;

/** Multiplier on top-down field camera distance; 0.25 → quarter the default altitude. */
export const FIELD_CAMERA_DISTANCE_SCALE = 0.25;

/**
 * Legibility floor: the web-mercator zoom the top-down field view is expected to reach at minimum,
 * so the dark basemap's streets/POIs read under the heatmap. The actual settle zoom is *computed*
 * from the framed field (`fieldPreloadPlan`) and is usually deeper; this is the floor the
 * `read_map_under_heatmap` e2e waits on (`waitForTile`, a `>=` check). Not a fixed preload level.
 */
export const FIELD_TILE_ZOOM = 8;

/** Earth circumference (metres) implied by the globe's sphere, for slippy tile ground sizes. */
const EARTH_CIRCUMFERENCE_M = (2 * Math.PI * GLOBE_RADIUS) / METERS_TO_UNITS;

/**
 * Side length (metres) of the heatmap *overlay quad* centred on the impact point: the whole
 * possible grid grown to its enclosing circle, so the loading disc covers everywhere the field
 * could land while inference runs. The baked data sits centred inside it (`StrewnHeatmap`).
 */
export function fieldQuadExtentM(heatmap: Heatmap | null): number {
  const dataExtentM = heatmap ? heatmap.grid * heatmap.cell_m : FIELD_EXTENT_M;
  return dataExtentM * FIELD_ENCLOSE_FACTOR;
}

/**
 * Side length (metres) of the smallest square, centred on the impact point, that contains every
 * cell with probability > 0 — the actual spread of the predicted field, not the full possible
 * grid. Near-zero tail cells are already dropped upstream, so the cells *are* the prob>0 region.
 * Falls back to the whole grid extent while no heatmap is loaded (the spread is still unknown).
 */
export function fieldProbExtentM(heatmap: Heatmap | null): number {
  if (!heatmap || heatmap.cells.length === 0) return FIELD_EXTENT_M;
  let maxAbs = 0;
  for (const [e, n, p] of heatmap.cells) {
    if (p <= 0) continue;
    maxAbs = Math.max(maxAbs, Math.abs(e), Math.abs(n));
  }
  if (maxAbs === 0) return FIELD_EXTENT_M;
  // +1 cell so each edge cell's full footprint is inside the square.
  return 2 * maxAbs + heatmap.cell_m;
}

/**
 * World-unit radius the top-down camera must fit to bring the predicted field's prob>0 spread
 * fully into view: the circle that circumscribes the prob-extent square.
 */
export function fieldFitRadiusUnits(heatmap: Heatmap | null): number {
  const halfDiagonalM = (fieldProbExtentM(heatmap) / 2) * Math.SQRT2;
  return halfDiagonalM * METERS_TO_UNITS;
}

/**
 * Top-down camera distance (world units) from the framed point that fits a sphere of `radius`
 * with `FIELD_VIEWPORT_FILL` slack. Uses the narrower half-FOV so it fits a portrait viewport too.
 */
export function fieldFrameDistance(camera: PerspectiveCamera, radius: number): number {
  const vHalf = (camera.fov * Math.PI) / 360; // (fov / 2) in radians
  const hHalf = Math.atan(Math.tan(vHalf) * camera.aspect);
  return (
    (radius / (Math.sin(Math.min(vHalf, hHalf)) * FIELD_VIEWPORT_FILL)) *
    FIELD_CAMERA_DISTANCE_SCALE
  );
}

/**
 * The slippy zoom level three-globe's tile engine settles on when the camera sits `distUnits` from
 * the globe centre. Mirrors three-slippy-map-globe's threshold ladder (`8 / 2^level`): it picks the
 * first level whose threshold ≤ the camera altitude in globe-radius units, so
 * `level = ceil(log2(8 / cameraDistance))`, clamped to the engine's range.
 */
export function fieldTileLevel(distUnits: number, maxLevel: number): number {
  const cameraDistance = (distUnits - GLOBE_RADIUS) / GLOBE_RADIUS;
  if (cameraDistance <= 0) return maxLevel;
  const level = Math.ceil(Math.log2(8 / cameraDistance));
  return Math.min(maxLevel, Math.max(0, level));
}

/** Slippy tile ground size (metres) at zoom `level` and latitude `lat`. */
function tileGroundSizeM(level: number, lat: number): number {
  return (EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180)) / 2 ** level;
}

/**
 * The preload plan for the strewn-field view: the zoom level the tile engine will *settle* on once
 * framed on the predicted field (derived from the same framing math the camera uses), and the tile
 * radius — centred on the impact point — needed to cover the field's prob>0 spread at that level.
 * `SceneTilePreloader` warms the `(2*radius+1)²` block, so those exact tiles resolve from cache the
 * moment the engine requests them on the field toggle. Matching the settle level is the point:
 * warm what the settled view actually shows, not a coarser stand-in.
 */
export function fieldPreloadPlan(
  camera: PerspectiveCamera,
  heatmap: Heatmap | null,
  lat: number,
  maxLevel: number,
): { level: number; radius: number } {
  const fit = fieldFrameDistance(camera, fieldFitRadiusUnits(heatmap));
  const level = fieldTileLevel(GLOBE_RADIUS + fit, maxLevel);
  const tilesAcross = fieldProbExtentM(heatmap) / tileGroundSizeM(level, lat);
  // Half the span, rounded up (the impact point may sit off-tile-centre); capped so a degenerate
  // field can't request an unbounded block. (2*radius+1)² tiles get warmed.
  const radius = Math.min(8, Math.max(1, Math.ceil(tilesAcross / 2)));
  return { level, radius };
}
