import * as THREE from "three";
import { world } from "../core";
import { globe, viewer } from "../components";
import { store } from "../../state/store";
import { flySceneAtom } from "../../state/atoms";

// three-globe renders at a radius of 100 world units (see Globe.tsx).
const GLOBE_RADIUS = 100;
// Camera distance at the default view, where drag speed is full (matches Scene
// and the point-size reference in LandingPoints).
const ROTATE_REF_DISTANCE = 350;
// Floor so the globe still rotates when the camera is right at the surface.
const MIN_ROTATE_SPEED = 0.03;

const _center = new THREE.Vector3();

/**
 * Scales OrbitControls' drag-to-orbit speed by the camera's altitude above the
 * surface. Panning is disabled, so dragging orbits the globe; near the surface a
 * full-speed drag sweeps across a huge ground distance, which feels frantic when
 * zoomed into a landing. Tying the speed to altitude gives fine control up close
 * and the normal feel when zoomed out.
 *
 * Exception: while a scripted scene is active (`flySceneAtom`), the orbit pivot is
 * the impact site / uncertainty wedge, not the globe centre, so `cameraFlySystem`
 * lets the user orbit *that*. There the drag→angle mapping is distance-independent
 * — a small nearby object — so the altitude throttle (which would floor the speed,
 * since the camera sits at the surface) is wrong and freezes the orbit. We restore
 * full speed during a scene so the wedge can be circled freely.
 */
export function controlsZoomSystem(): void {
  const globeMatch = world.first(globe);
  const viewerMatch = world.first(viewer);
  if (!globeMatch || !viewerMatch) return;

  const [, globeData] = globeMatch;
  const [, viewerData] = viewerMatch;
  const { camera, controls } = viewerData;
  if (!controls) return;

  // Pan is only meaningful when orbiting a local target (the wedge) during a
  // scene; in the globe view dragging orbits the planet and a pan would slide it
  // off-centre, so it stays off there. Enabling it in-scene makes the controls
  // feel the same up close as they do zoomed out: orbit + zoom + pan throughout.
  const inScene = store.get(flySceneAtom) !== null;
  controls.enablePan = inScene;

  // Orbiting the wedge in a scene: full speed, no globe-altitude throttle.
  if (inScene) {
    controls.rotateSpeed = 1;
    return;
  }

  const dist = camera.position.distanceTo(globeData.object.getWorldPosition(_center));
  const altitude = dist - GLOBE_RADIUS;
  const refAltitude = ROTATE_REF_DISTANCE - GLOBE_RADIUS;
  // Linear in altitude: full speed at the reference view, easing toward the floor
  // as the camera nears the ground. Capped at 1 so zooming out past the reference
  // doesn't overspeed.
  controls.rotateSpeed = THREE.MathUtils.clamp(altitude / refAltitude, MIN_ROTATE_SPEED, 1);
}
