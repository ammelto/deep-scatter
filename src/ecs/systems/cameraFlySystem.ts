import * as THREE from "three";
import { world } from "../core";
import { globe, viewer } from "../components";
import { store } from "../../state/store";
import { flySceneAtom, frameSphereAtom, type FlyPhase } from "../../state/atoms";
import { setActiveTileSite } from "../../scene/tileSources";
import { CONE_BOUNDING_CENTER_HEIGHT, CONE_BOUNDING_RADIUS } from "../../scene/coneModel";

// Camera *height* over the impact point, as a fraction of the globe radius. Tuned
// for the deepest zoom — low enough that the engine requests Alidade Smooth Dark's
// deepest levels (up to TILE_MAX_LEVEL = 20) and the satellite→dark-basemap switch
// (see tileSources) triggers. This is the vertical height above the surface; the
// oblique framing below offsets the camera horizontally on top of it.
const FLY_ALTITUDE = 0.0015;
/**
 * Elevation of the camera above the impact site's local horizon, in degrees. We
 * deliberately come in low (not birds-eye) so the meteor's cone of uncertainty,
 * which rises from the impact point toward the sky, reads as a shape on approach
 * rather than collapsing to a circle seen from directly overhead.
 */
const FLY_ELEVATION_DEG = 20;
/**
 * Slack around the cone's bounding sphere when Step 2 frames it, so it sits
 * comfortably inside the viewport rather than touching the edges.
 */
const FRAME_MARGIN = 1.18;
/**
 * Degrees of latitude used to derive the local "north" tangent, which fixes the
 * viewing azimuth: the camera sits to the south of the point and looks north, so
 * north is up-screen. Small enough to read as the true tangent at the point.
 */
const NORTH_DELTA_DEG = 2;
/**
 * OrbitControls' minDistance is set for the globe view (just outside the radius-100
 * surface). Once we retarget onto the impact point itself the camera sits ~2 units
 * away, so we relax the clamp during the fly or `controls.update()` would shove the
 * camera back out to 101 and undo the framing.
 */
const FLY_MIN_DISTANCE = 0.5;
/** Distance from the globe centre the camera pulls back to when the scene exits. */
const EXIT_DISTANCE = 350;
/** Seconds a zoom/tilt transition takes. The exit pull-back gets a touch longer. */
const FLY_DURATION = 1.1;
const EXIT_DURATION = 1.4;

const DEG2RAD = Math.PI / 180;

// World "up" — the camera's orbit axis in the globe view and Step 1's top-down
// zoom. Step 2 swaps it for the site's surface normal (see `destUp` below).
const WORLD_UP = new THREE.Vector3(0, 1, 0);

/** Cubic ease-in-out: gentle acceleration and deceleration for a smooth tween. */
function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Quintic ease-out: moves off immediately then decelerates over a long, soft tail.
 * Used for the exit pull-back so the zoom-out settles gently into the globe view.
 */
function easeOutQuint(t: number): number {
  return 1 - Math.pow(1 - t, 5);
}

// The phase we last steered toward, our normalised progress (0→1) along its ease,
// and whether it has settled. While a phase is settled the system stops driving the
// camera so the user's own orbit/zoom isn't fought; a phase change (or a new scene)
// re-arms the ease from the camera's current pose. The saved minDistance is the
// globe-view clamp, captured so exit can restore it.
let lastPhase: FlyPhase | null = null;
let progress = 0;
let settled = false;
let savedMinDistance: number | null = null;

// Scratch vectors reused each frame so the system allocates nothing. `startPos`/
// `startTarget` hold the camera pose captured when a phase begins, so the cubic
// tween interpolates from there to `dest`/`destTarget`.
const dest = new THREE.Vector3();
const destTarget = new THREE.Vector3();
const destUp = new THREE.Vector3();
const startPos = new THREE.Vector3();
const startTarget = new THREE.Vector3();
const startUp = new THREE.Vector3();
const center = new THREE.Vector3();
const point = new THREE.Vector3();
const coneCenter = new THREE.Vector3();
const northPoint = new THREE.Vector3();
const normal = new THREE.Vector3();
const north = new THREE.Vector3();
const dir = new THREE.Vector3();

/**
 * Camera distance from a target that fits a sphere of `radius` (centred on the
 * target) inside the frustum, with `FRAME_MARGIN` slack. Uses the narrower of the
 * vertical and horizontal half-FOVs, so the sphere fits on a portrait viewport too.
 */
function frameDistance(camera: THREE.PerspectiveCamera, radius: number): number {
  const vHalf = THREE.MathUtils.degToRad(camera.fov) / 2;
  const hHalf = Math.atan(Math.tan(vHalf) * camera.aspect);
  return (radius / Math.sin(Math.min(vHalf, hHalf))) * FRAME_MARGIN;
}

/**
 * Drives the scripted camera scene started by clicking a landing. The scene runs
 * in phases (see `flySceneAtom`), advanced by the stepper UI:
 *
 *   - "zoom" (Step 1): ease straight down onto the impact point — a top-down view.
 *   - "tilt" (Step 2): tilt to `FLY_ELEVATION_DEG` above the local horizon, looking
 *     at the point from the south, so the cone of uncertainty (drawn there later)
 *     reads as a shape rather than collapsing to a circle seen from overhead.
 *   - "exit": un-tilt and pull back out to the globe, then tear the scene down.
 *
 * Each phase tweens in over a fixed duration — zoom/tilt with a cubic ease-in-out
 * (smooth acceleration and deceleration), the exit with a softer quintic ease-out
 * (an immediate pull-away that settles gently) — and then *settles*: the system
 * stops steering so the user can orbit, zoom, and pan freely (pan is enabled for
 * the scene; see controlsZoomSystem) until they press Next or X. The wedge centre
 * is the orbit target the fly-in lands on, and stays the pivot until the user pans
 * away from it. In Step 2 the camera's up is set to the site's surface normal so
 * OrbitControls circles the wedge about its *local* vertical — without it a drag
 * wraps over the world poles and rolls the whole globe. All vectors come from the
 * globe's own `getCoords` and are converted to world space each frame, keeping the
 * framing correct as the camera flies in.
 */
export function cameraFlySystem(dt: number): void {
  const scene = store.get(flySceneAtom);
  if (!scene) {
    lastPhase = null;
    settled = false;
    return;
  }

  const globeMatch = world.first(globe);
  const viewerMatch = world.first(viewer);
  if (!globeMatch || !viewerMatch) return;

  const [, globeData] = globeMatch;
  const [, viewerData] = viewerMatch;
  const { object } = globeData;
  const { camera, controls } = viewerData;
  const { target, phase } = scene;

  // Capture the globe-view zoom clamp once, so exit can put it back.
  if (controls && savedMinDistance === null) savedMinDistance = controls.minDistance;

  // The impact point on the surface, and the globe centre, in world space.
  const surface = object.getCoords(target.lat, target.lng, 0);
  point.set(surface.x, surface.y, surface.z);
  object.localToWorld(point);
  object.getWorldPosition(center);

  // Local "up" at the point is just its direction from the globe centre.
  normal.copy(point).sub(center).normalize();

  // Pick the destination position and orbit target for this phase.
  if (phase === "exit") {
    // Pull straight back out along the point's normal and look at the globe again.
    dest.copy(center).addScaledVector(normal, EXIT_DISTANCE);
    destTarget.copy(center);
    // Restore the world orbit axis for the globe view we're returning to.
    destUp.copy(WORLD_UP);
  } else if (phase === "zoom") {
    // Step 1: straight down, a fixed altitude above the point (top-down).
    const height = FLY_ALTITUDE * center.distanceTo(point);
    dest.copy(point).addScaledVector(normal, height);
    destTarget.copy(point);
    // Top-down: the view looks down the normal, so keep the world up — a local-up
    // axis here would be parallel to the view and make the orbit degenerate.
    destUp.copy(WORLD_UP);
    // Relax the globe-view zoom clamp so the close target isn't shoved back out.
    if (controls) controls.minDistance = Math.min(controls.minDistance, FLY_MIN_DISTANCE);
  } else {
    // Step 2: tilt to the oblique azimuth and frame the *whole* uncertainty cone,
    // however wide. Local "north" tangent fixes the azimuth — aim a couple of
    // degrees poleward and project onto the tangent plane (sampling toward the
    // equator and flipping near the pole; any tangent as a last resort).
    const poleward = target.lat + NORTH_DELTA_DEG <= 89;
    const refLat = poleward ? target.lat + NORTH_DELTA_DEG : target.lat - NORTH_DELTA_DEG;
    const ref = object.getCoords(refLat, target.lng, 0);
    northPoint.set(ref.x, ref.y, ref.z);
    object.localToWorld(northPoint);
    north
      .copy(northPoint)
      .sub(point)
      .multiplyScalar(poleward ? 1 : -1)
      .projectOnPlane(normal);
    if (north.lengthSq() < 1e-8) north.set(0, 1, 0).projectOnPlane(normal);
    north.normalize();

    // Orbit the uncertainty geometry's bounding-sphere centre and pull back far
    // enough to fit that sphere in the frustum, so it sits fully in frame whatever
    // its size. Prefer the *real* per-site trajectory bundle's sphere (published by
    // TrajectoryBundle, in globe-local coords) once it's loaded; fall back to the
    // static prior-cone bounds (centre up the normal from the apex) otherwise.
    const frame = store.get(frameSphereAtom);
    let fitRadius: number;
    if (frame) {
      coneCenter.set(frame.center[0], frame.center[1], frame.center[2]);
      object.localToWorld(coneCenter);
      fitRadius = frame.radius;
    } else {
      coneCenter.copy(point).addScaledVector(normal, CONE_BOUNDING_CENTER_HEIGHT);
      fitRadius = CONE_BOUNDING_RADIUS;
    }
    // Camera sits south of and above: up by sin(e), pulled south (−north) by cos(e).
    const e = FLY_ELEVATION_DEG * DEG2RAD;
    dir.copy(normal).multiplyScalar(Math.sin(e)).addScaledVector(north, -Math.cos(e));
    const fit = frameDistance(camera as THREE.PerspectiveCamera, fitRadius);
    dest.copy(coneCenter).addScaledVector(dir, fit);
    destTarget.copy(coneCenter);
    // Anchor the orbit to the site's local vertical (the surface normal), not world
    // up: OrbitControls measures azimuth/elevation about `camera.up`, so with the
    // wedge sitting off to the side of the globe, a world-up axis makes a drag wrap
    // over the world poles and roll the whole globe. Local up lets the user circle
    // the wedge and tilt cleanly, the way orbiting a centred object feels.
    destUp.copy(normal);
    // Relax the globe-view zoom clamp so the close target isn't shoved back out.
    if (controls) controls.minDistance = Math.min(controls.minDistance, FLY_MIN_DISTANCE);
  }

  // A new phase (or scene) re-arms the cubic tween from the camera's current pose.
  if (phase !== lastPhase) {
    lastPhase = phase;
    progress = 0;
    settled = false;
    startPos.copy(camera.position);
    startTarget.copy(controls ? controls.target : destTarget);
    startUp.copy(camera.up);
  }

  // Once settled, the view is the user's: orbit, zoom, and pan (enabled for the
  // scene in controlsZoomSystem) around the wedge until they advance or exit. We
  // deliberately stop forcing the orbit target — the globe doesn't rotate during a
  // scene, so the pivot stays put on its own, and re-pinning it every frame would
  // snap any pan straight back to the wedge centre.
  if (settled) {
    // Hold the orbit axis so dragging keeps circling the wedge about its local
    // vertical (Step 2) or the world axis (globe view) rather than drifting.
    camera.up.copy(destUp);
    controls?.update();
    return;
  }

  // Advance the ease and interpolate both the camera and its target. Zoom/tilt use
  // a cubic ease-in-out; the exit pull-back uses a softer quintic ease-out.
  progress = Math.min(progress + dt / (phase === "exit" ? EXIT_DURATION : FLY_DURATION), 1);
  const eased = phase === "exit" ? easeOutQuint(progress) : easeInOutCubic(progress);
  camera.position.lerpVectors(startPos, dest, eased);
  controls?.target.lerpVectors(startTarget, destTarget, eased);
  // Ease the orbit axis between world up and the site's local up alongside the
  // move, so the roll change (Step 1 ↔ Step 2 ↔ exit) is smooth and masked by the
  // camera's own travel. Normalised since a lerp of two unit vectors shortens.
  camera.up.copy(startUp).lerp(destUp, eased).normalize();
  controls?.update();

  if (progress >= 1) {
    settled = true;
    if (phase === "exit") {
      // Restore the globe view and end the scene.
      if (controls && savedMinDistance !== null) controls.minDistance = savedMinDistance;
      savedMinDistance = null;
      setActiveTileSite(null);
      store.set(flySceneAtom, null);
    }
  }
}
