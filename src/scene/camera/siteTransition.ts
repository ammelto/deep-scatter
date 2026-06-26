import { GLOBE_RADIUS, METERS_TO_UNITS } from "./enuFrame";

/** Arc length below which a mid-scene reselect glides straight to the new cone view. */
export const DIRECT_SWITCH_ARC_UNITS = 3;

/** Two points are the same site when their coordinates coincide (no jump to make). */
export function sameTarget(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): boolean {
  return Math.abs(a.lat - b.lat) < 1e-9 && Math.abs(a.lng - b.lng) < 1e-9;
}

/** Camera distance from globe centre during a settled entry-cone view (~3 units above the surface). */
export const CONE_CAMERA_DISTANCE = GLOBE_RADIUS + 3;

/**
 * Surface separation (world units) at which a site switch pulls back to the full globe
 * exit distance (~5100 km on the real earth).
 */
export const FULL_EXIT_ARC_UNITS = 80;

/** Great-circle distance between two geographic points, in metres. */
export function surfaceDistanceM(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const earthRadiusM = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * earthRadiusM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Arc length along the globe between two points, in world units. */
export function surfaceArcUnits(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  return surfaceDistanceM(a, b) * METERS_TO_UNITS;
}

function smoothstep(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

/**
 * How far from the globe centre the camera should pull back when switching from one
 * flown-in site to another. Nearby sites stay close to the entry-cone altitude; far
 * sites ease out to the full globe exit distance.
 */
export function exitDistanceForSiteSwitch(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  fullExitDistance: number,
): number {
  const t = smoothstep(surfaceArcUnits(from, to) / FULL_EXIT_ARC_UNITS);
  return CONE_CAMERA_DISTANCE + t * (fullExitDistance - CONE_CAMERA_DISTANCE);
}
