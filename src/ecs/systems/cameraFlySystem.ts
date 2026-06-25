import * as THREE from "three";
import { world } from "../core";
import { globe, viewer } from "../components";
import { store } from "../../state/store";
import { flySceneAtom, frameSphereAtom, type FlyPhase } from "../../state/atoms";
import { setActiveTileSite } from "../../scene/tileSources";
import { CONE_HEIGHT, CONE_THETA0_DEG, coneRimRadius } from "../../scene/coneModel";
import { METERS_TO_UNITS } from "../../scene/enuFrame";

/**
 * Elevation of the camera above the impact site's local horizon, in degrees, for
 * Step 1. We deliberately come in low (not birds-eye) so the meteor's cone of
 * uncertainty, which rises from the impact point toward the sky, reads as a shape
 * rather than collapsing to a circle seen from directly overhead.
 */
const FLY_ELEVATION_DEG = 20;
/**
 * Slack around the framed bounding sphere (the cone in Step 1, the strewn-field
 * grid in Step 2) so it sits comfortably inside the viewport rather than touching
 * the edges.
 */
const FRAME_MARGIN = 1.18;
/**
 * Radius (world units) Step 2 frames over the predicted strewn-field heatmap. The field
 * itself spans 120 km (inference grid 48 × 2.5 km cells), but framing the *whole* grid
 * sits the camera so high the basemap is unreadable. We deliberately frame a much tighter
 * region centred on the impact point — the densest, most-searchable part of the field —
 * so the camera comes in to street level: close enough that the tile engine streams in
 * roads and points of interest the hunter can actually navigate by, with the heatmap
 * (lower opacity now) laid over them. The user can still zoom out to see the full field.
 */
const FIELD_VIEW_RADIUS_M = 4_000;
const FIELD_FIT_RADIUS = FIELD_VIEW_RADIUS_M * METERS_TO_UNITS;
/**
 * Degrees of latitude used to derive the local "north" tangent, which fixes the
 * viewing azimuth: the camera sits to the south of the point and looks north, so
 * north is up-screen. Small enough to read as the true tangent at the point.
 */
const NORTH_DELTA_DEG = 2;
/**
 * OrbitControls' minDistance is set for the globe view (just outside the radius-100
 * surface). Once we retarget onto the impact point itself the camera sits well under a
 * unit away (the field view comes in to ~0.17 units / street level), so we relax the
 * clamp during the fly or `controls.update()` would shove the camera back out and undo
 * the framing. Kept below the closest framed distance so the street-level zoom holds.
 */
const FLY_MIN_DISTANCE = 0.1;
/** Distance from the globe centre the camera pulls back to when the scene exits. */
const EXIT_DISTANCE = 350;
/** Seconds a zoom/tilt transition takes. The exit pull-back gets a touch longer. */
const FLY_DURATION = 1.1;
const EXIT_DURATION = 1.4;
/** Scale the published bundle sphere so the oblique cone view fills the frame. */
const CONE_FRAME_RADIUS_SCALE = 0.38;
/** Hold the cone ease open this long for per-site geometry before falling back. */
const CONE_FRAME_WAIT_SEC = 3;

const DEG2RAD = Math.PI / 180;

// World "up" — the camera's orbit axis in the globe view and Step 2's birds-eye
// top-down. Step 1 swaps it for the site's surface normal (see `destUp` below).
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
/** Whether the cone phase already had a per-site framing sphere last frame. */
let coneHadFrameSphere = false;
/** Seconds spent waiting for a per-site framing sphere before settling on fallback. */
let coneFrameWait = 0;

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
 * in phases (see `flySceneAtom`), switched by the properties panel's view toggle:
 *
 *   - "cone" (Step 1): tilt to `FLY_ELEVATION_DEG` above the local horizon, looking
 *     at the point from the south, and frame the uncertainty cone with its parameter
 *     labels, so the cone reads as a shape rather than collapsing to a circle seen
 *     from overhead.
 *   - "field" (Step 2): rise to a birds-eye, straight-down view over the predicted
 *     strewn-field heatmap and frame the whole field grid, so the heatmap (the cone
 *     fades back here; see `SiteConeWedge`) becomes the focus and the camera anchor.
 *   - "exit": pull back out to the globe, then tear the scene down.
 *
 * Each phase tweens in over a fixed duration — cone/field with a cubic ease-in-out
 * (smooth acceleration and deceleration), the exit with a softer quintic ease-out
 * (an immediate pull-away that settles gently) — and then *settles*: the system
 * stops steering so the user can orbit, zoom, and pan freely (pan is enabled for
 * the scene; see controlsZoomSystem) until they switch view or close. The framed centre
 * is the orbit target the fly-in lands on, and stays the pivot until the user pans
 * away from it. In Step 1 the camera's up is set to the site's surface normal so
 * OrbitControls circles the wedge about its *local* vertical — without it a drag
 * wraps over the world poles and rolls the whole globe; Step 2's top-down keeps the
 * world up (a local-up axis there is parallel to the view and degenerate). All
 * vectors come from the globe's own `getCoords` and are converted to world space
 * each frame, keeping the framing correct as the camera flies in.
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
  } else if (phase === "cone") {
    // Step 1: tilt to the oblique azimuth and frame the *whole* uncertainty cone,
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
      fitRadius = frame.radius * CONE_FRAME_RADIUS_SCALE;
    } else {
      // Mean prior cone while geometry loads (tighter than the θ_min worst-case bound).
      coneCenter.copy(point).addScaledVector(normal, CONE_HEIGHT / 2);
      fitRadius = coneRimRadius(CONE_THETA0_DEG);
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
  } else {
    // Step 2: rise to a birds-eye, straight-down view over the predicted strewn-field
    // heatmap, which spreads flat across the ground around the impact point. The camera
    // anchors on the field centre and pulls straight up the normal, in close to street
    // level (a tight central crop of the field, not the whole 120 km grid) so the basemap
    // streets/POIs read under the overlay; the cone fades back (SiteConeWedge) so the
    // heatmap is the focus. Always frame the tight central crop — the bundle's bounding
    // sphere (`frameSphereAtom`) covers the whole wedge and would sit the camera too high.
    coneCenter.copy(point); // the impact point — the heatmap grid is centred on it
    const fitRadius = FIELD_FIT_RADIUS;
    const fit = frameDistance(camera as THREE.PerspectiveCamera, fitRadius);
    dest.copy(coneCenter).addScaledVector(normal, fit);
    destTarget.copy(coneCenter);
    // Top-down: the view looks down the normal, so keep the world up — a local-up
    // axis here would be parallel to the view and make the orbit degenerate.
    destUp.copy(WORLD_UP);
    // Relax the globe-view zoom clamp so the close target isn't shoved back out.
    if (controls) controls.minDistance = Math.min(controls.minDistance, FLY_MIN_DISTANCE);
  }

  // A new phase (or scene) re-arms the cubic tween from the camera's current pose.
  if (phase !== lastPhase) {
    lastPhase = phase;
    progress = 0;
    settled = false;
    coneHadFrameSphere = false;
    coneFrameWait = 0;
    startPos.copy(camera.position);
    startTarget.copy(controls ? controls.target : destTarget);
    startUp.copy(camera.up);
  }

  // Site geometry often finishes loading mid fly-in — restart the ease from the
  // current pose when the real bundle sphere arrives so we tighten onto the wedge.
  const frameSphere = phase === "cone" ? store.get(frameSphereAtom) : null;
  if (phase === "cone" && frameSphere && !coneHadFrameSphere && progress > 0) {
    settled = false;
    progress = 0;
    startPos.copy(camera.position);
    startTarget.copy(controls ? controls.target : destTarget);
    startUp.copy(camera.up);
  }
  coneHadFrameSphere = phase === "cone" && frameSphere !== null;
  if (phase === "cone" && !frameSphere) coneFrameWait += dt;
  else coneFrameWait = 0;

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
    const holdForFrame =
      phase === "cone" && frameSphere === null && coneFrameWait < CONE_FRAME_WAIT_SEC;
    if (!holdForFrame) settled = true;
    if (phase === "exit") {
      // The pull-back to the globe is done. Restore the globe-view zoom clamp first
      // (the next phase recaptures it on its opening frame).
      if (controls && savedMinDistance !== null) controls.minDistance = savedMinDistance;
      savedMinDistance = null;
      if (scene.next) {
        // A site was reselected mid-scene: now that we're back at the globe, re-enter at
        // the pending site's cone. Retarget the tiles to it (held off until now so the
        // old site's tiles weren't requested during the pull-back). The phase change back
        // to "cone" re-arms the tween, so the camera dives in from the globe.
        const { target: nextTarget, tileSiteId, siteName } = scene.next;
        setActiveTileSite(tileSiteId);
        store.set(flySceneAtom, { target: nextTarget, phase: "cone", siteName });
      } else {
        // Restore the globe view and end the scene.
        setActiveTileSite(null);
        store.set(flySceneAtom, null);
      }
    }
  }
}
