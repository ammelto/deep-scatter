import * as THREE from "three";
import { world } from "../core";
import { globe, viewer } from "../components";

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
 */
export function controlsZoomSystem(): void {
  const globeMatch = world.first(globe);
  const viewerMatch = world.first(viewer);
  if (!globeMatch || !viewerMatch) return;

  const [, globeData] = globeMatch;
  const [, viewerData] = viewerMatch;
  const { camera, controls } = viewerData;
  if (!controls) return;

  const dist = camera.position.distanceTo(globeData.object.getWorldPosition(_center));
  const altitude = dist - GLOBE_RADIUS;
  const refAltitude = ROTATE_REF_DISTANCE - GLOBE_RADIUS;
  // Linear in altitude: full speed at the reference view, easing toward the floor
  // as the camera nears the ground. Capped at 1 so zooming out past the reference
  // doesn't overspeed.
  controls.rotateSpeed = THREE.MathUtils.clamp(altitude / refAltitude, MIN_ROTATE_SPEED, 1);
}
