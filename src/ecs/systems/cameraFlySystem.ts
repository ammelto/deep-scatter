import * as THREE from "three";
import { world } from "../core";
import { globe, viewer } from "../components";
import { store } from "../../state/store";
import { flyTargetAtom } from "../../state/atoms";
import { setActiveTileSite } from "../../scene/tileSources";

// Camera altitude over the target, as a fraction of the globe radius. Tuned to
// land just inside OrbitControls' minDistance (101 at radius 100 → ~0.01), i.e.
// the deepest zoom — so the highest tile levels load and the satellite→OSM switch
// (see tileSources) is triggered. Kept a hair above minDistance to avoid clamping.
const FLY_ALTITUDE = 0.012;
/** Approach rate: higher converges faster. Frame-rate independent (see below). */
const FLY_STIFFNESS = 4;
/** Snap-and-finish once the camera is this close (world units) to the target. */
const ARRIVE_EPSILON = 0.5;

// Scratch vectors reused each frame so the system allocates nothing.
const dest = new THREE.Vector3();
const center = new THREE.Vector3();

/**
 * Animates the camera down to a clicked landing. When `flyTargetAtom` holds a
 * lat/lng, this eases the camera toward that point at low altitude — framing the
 * site so the tile engine streams imagery in — then clears the atom on arrival.
 *
 * The destination comes from the globe's own `getCoords` (the same transform the
 * landing points use), converted into world space for the camera. Easing uses an
 * exponential approach scaled by `dt`, so it's smooth and frame-rate independent.
 */
export function cameraFlySystem(dt: number): void {
  const target = store.get(flyTargetAtom);
  if (!target) return;

  const globeMatch = world.first(globe);
  const viewerMatch = world.first(viewer);
  if (!globeMatch || !viewerMatch) return;

  const [, globeData] = globeMatch;
  const [, viewerData] = viewerMatch;
  const { object } = globeData;
  const { camera, controls } = viewerData;

  // Destination: the landing's surface point at FLY_ALTITUDE, in world space.
  const local = object.getCoords(target.lat, target.lng, FLY_ALTITUDE);
  dest.set(local.x, local.y, local.z);
  object.localToWorld(dest);

  // Look at the globe centre so the point sits framed ahead of the camera.
  object.getWorldPosition(center);
  controls?.target.copy(center);

  // Exponential ease-in toward the destination, independent of frame rate.
  const alpha = 1 - Math.exp(-FLY_STIFFNESS * dt);
  camera.position.lerp(dest, alpha);
  controls?.update();

  if (camera.position.distanceTo(dest) < ARRIVE_EPSILON) {
    camera.position.copy(dest);
    controls?.update();
    store.set(flyTargetAtom, null);
    // Arrived: stop tagging further tile requests with this site.
    setActiveTileSite(null);
  }
}
