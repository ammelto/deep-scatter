/**
 * Geometry of the trajectory uncertainty cone, shared by the renderer
 * (`UncertaintyCone`) and the camera scene (`cameraFlySystem`, which frames it in
 * Step 2). Pure numbers — no three/React — so a system can import it freely.
 *
 * The constants mirror `model/synthetic/params.py` exactly so the drawn cone is
 * the one the generator sampled; keep them in sync if those priors change.
 */

// Entry-elevation prior (params.py: theta0 / theta_min / theta_max), degrees.
export const CONE_THETA0_DEG = 45;
export const CONE_THETA_MIN_DEG = 20;
export const CONE_THETA_MAX_DEG = 70;
// Mean burst altitude in km: midpoint of the H_b prior (params.py: hb_min/hb_max,
// 15–35 km). The cone's height; a rim's radius is H·cotθ off it.
export const CONE_BURST_ALTITUDE_KM = 25;

// params.py r_earth = 6_371_000 m, and three-globe renders at radius 100, so this
// converts the physical km dimensions into globe world units.
const GLOBE_RADIUS = 100;
const EARTH_RADIUS_KM = 6371;
const KM_TO_UNITS = GLOBE_RADIUS / EARTH_RADIUS_KM;
const DEG2RAD = Math.PI / 180;

/** Cone height (apex→rim along the local normal), in globe world units. */
export const CONE_HEIGHT = CONE_BURST_ALTITUDE_KM * KM_TO_UNITS;

/** Rim radius d = H·cot(θ) for an entry elevation `thetaDeg`, in physical km. */
export function coneRimRadiusKm(thetaDeg: number): number {
  return CONE_BURST_ALTITUDE_KM / Math.tan(thetaDeg * DEG2RAD);
}

/** Rim radius d = H·cot(θ) for an entry elevation `thetaDeg`, in world units. */
export function coneRimRadius(thetaDeg: number): number {
  return coneRimRadiusKm(thetaDeg) * KM_TO_UNITS;
}

// The shallowest entry (θ_min) makes the widest cone, so it dominates the extent.
const MAX_RIM_RADIUS = coneRimRadius(CONE_THETA_MIN_DEG);

/**
 * Bounding sphere of the whole cone (widest included), for framing. The widest
 * rim circle dominates: its radius (MAX_RIM_RADIUS) exceeds the cone height, so the
 * apex and every surface point lie inside the sphere centred at that rim's centre —
 * which sits `CONE_HEIGHT` up the local normal from the apex (the impact site).
 */
export const CONE_BOUNDING_CENTER_HEIGHT = CONE_HEIGHT;
export const CONE_BOUNDING_RADIUS = MAX_RIM_RADIUS;
