import * as THREE from "three";
import type ThreeGlobe from "three-globe";

// three-globe renders at radius 100 (= Earth radius), so metres map to world units
// by this factor; 10 km becomes ~0.157 units.
export const GLOBE_RADIUS = 100;
const EARTH_RADIUS_M = 6_371_000;
export const METERS_TO_UNITS = GLOBE_RADIUS / EARTH_RADIUS_M;

export type Frame = {
  origin: THREE.Vector3;
  east: THREE.Vector3;
  north: THREE.Vector3;
  up: THREE.Vector3;
};

/**
 * Orthonormal ENU basis (east, north, up) and the site origin, in globe-local
 * space, for mapping a site's local ENU-metre geometry onto the globe. The origin
 * and `up` come straight from the surface point; `north` is the poleward tangent
 * (flipped near the pole), and `east = north × up`.
 */
export function tangentFrame(globe: ThreeGlobe, lat: number, lng: number): Frame {
  const o = globe.getCoords(lat, lng, 0);
  const origin = new THREE.Vector3(o.x, o.y, o.z);
  const up = origin.clone().normalize();
  const refLat = lat + (lat > 89 ? -0.5 : 0.5);
  const r = globe.getCoords(refLat, lng, 0);
  const north = new THREE.Vector3(r.x, r.y, r.z)
    .sub(origin)
    .multiplyScalar(lat > 89 ? -1 : 1)
    .projectOnPlane(up)
    .normalize();
  const east = new THREE.Vector3().crossVectors(north, up).normalize();
  north.crossVectors(up, east).normalize(); // re-orthogonalise
  return { origin, east, north, up };
}

/** Map an ENU-metre point to a globe-local world position via the site frame. */
export function enuToLocal(frame: Frame, e: number, n: number, u: number): THREE.Vector3 {
  return frame.origin
    .clone()
    .addScaledVector(frame.east, e * METERS_TO_UNITS)
    .addScaledVector(frame.north, n * METERS_TO_UNITS)
    .addScaledVector(frame.up, u * METERS_TO_UNITS);
}

/** Unit horizontal direction (in globe-local space) for a compass azimuth, measured
 * from North toward East — i.e. the ENU ground direction `(sinθ, cosθ)`. */
export function azimuthDir(frame: Frame, azimuthDeg: number): THREE.Vector3 {
  const a = THREE.MathUtils.degToRad(azimuthDeg);
  return frame.east
    .clone()
    .multiplyScalar(Math.sin(a))
    .addScaledVector(frame.north, Math.cos(a))
    .normalize();
}

/** Unit 3D direction (globe-local) of an entry ray: the compass azimuth `azDeg`
 *  lifted `thetaDeg` above the horizon toward the site's local up. At θ=0 it lies
 *  on the ground along the azimuth; at θ=90 it points straight up. */
export function flightDir(frame: Frame, azDeg: number, thetaDeg: number): THREE.Vector3 {
  const t = THREE.MathUtils.degToRad(thetaDeg);
  return azimuthDir(frame, azDeg)
    .multiplyScalar(Math.cos(t))
    .addScaledVector(frame.up, Math.sin(t))
    .normalize();
}
