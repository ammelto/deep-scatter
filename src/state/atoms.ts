import { atom } from "jotai";
import type { Landing } from "../api/landings";
import type { MetbullSite } from "../api/metbull";
import type { SiteGeometry } from "../api/siteGeometry";

/**
 * UI-facing configuration for the scene. These atoms are the "component data
 * mapped to entities" — the UI writes them, and `globeConfigSystem` reads them
 * each frame and applies the values onto the matching entities/objects.
 *
 * Adding a new tunable is a three-step pattern:
 *   1. add an atom here,
 *   2. read it in a system and apply it to an entity,
 *   3. bind a control to it in the UI.
 */

/** Toggle the atmospheric glow shell around the globe. */
export const atmosphereAtom = atom(true);

/** Toggle the meteorite landing points layer. */
export const showPointsAtom = atom(true);

/**
 * Toggle the Meteoritical Bulletin seed-sites layer: observed falls re-derived
 * offline from the archived metbull records, drawn as a distinct reference layer
 * beside the NASA landings. Off by default. The `metbullSitesAtom` below holds
 * the fetched data; `MetbullPoints` reads both.
 */
export const showMetbullAtom = atom(false);

/**
 * Toggle the age-bars layer: a vertical column rising from each dated landing
 * site, its height proportional to the meteorite's age (older → taller).
 */
export const showAgeBarsAtom = atom(false);

/**
 * Whether the satellite tile engine streams imagery as the camera zooms in.
 * Tiles are always on for users (there is no UI toggle); the only way to turn
 * them off is the `?tiles=off` URL flag, a dev/e2e affordance that keeps the
 * hover/drift journey deterministic and secret-free (no STADIA_KEY needed).
 */
function initialTilesEnabled(): boolean {
  if (typeof window === "undefined") return true;
  return new URLSearchParams(window.location.search).get("tiles") !== "off";
}
export const tilesEnabledAtom = atom(initialTilesEnabled());

/**
 * Filter: when true, restrict the landings layer to meteorites that have a
 * mapped strewn field (`landing.has_strewnfield`). The points layer reads this
 * to subset what it draws and picks; off by default (show everything).
 */
export const hasStrewnfieldAtom = atom(false);

/**
 * Phases of the scripted, stepper-driven camera scene started by clicking a
 * landing:
 *   - "zoom": Step 1 — ease straight down onto the impact point (top-down).
 *   - "tilt": Step 2 — tilt to the low, oblique azimuth view of the point.
 *   - "exit": un-tilt and pull back out to the globe, then end the scene.
 */
export type FlyPhase = "zoom" | "tilt" | "exit";

/**
 * The active camera scene, or `null` when idle. `cameraFlySystem` reads `phase`
 * to pick the destination and drives the camera there; the stepper UI advances
 * the phase (Next: zoom→tilt, X: →exit). Each phase eases in then *settles*, so
 * the user can still orbit/zoom/pan (pan is enabled while a scene runs) until they
 * advance. On exit
 * arrival the system clears this atom and restores the globe view. Set by a
 * landing click on the globe or by picking a site in the search list.
 */
export type FlyScene = {
  target: { lat: number; lng: number };
  phase: FlyPhase;
  // The site's name, used to fetch its trajectory bundle (`/api/site-geometry`).
  // Absent for callers that don't identify a named site.
  siteName?: string;
};
export const flySceneAtom = atom<FlyScene | null>(null);

/**
 * The framing sphere of the active scene's trajectory bundle, in globe-local
 * coordinates — published by `TrajectoryBundle` once its geometry loads and read
 * by `cameraFlySystem` so Step 2 fits the *actual* bundle (paths + ellipse),
 * whatever its size. `null` falls back to the static prior-cone bounds.
 */
export type FrameSphere = { center: [number, number, number]; radius: number };
export const frameSphereAtom = atom<FrameSphere | null>(null);

/**
 * The active scene's fetched trajectory bundle, or `null` while none is loaded (no
 * site picked yet, fetch in flight, or a site without committed geometry).
 * `TrajectoryBundle` fills it and renders the paths; `UncertaintyCone` reads it to
 * fall back to the static prior cone only when there is no bundle to show.
 */
export const siteGeometryAtom = atom<SiteGeometry | null>(null);

/**
 * The meteorite landings fetched from the Python service, in globe-ready form.
 * Filled once by `useLandings`; the points layer reads it to build the cloud.
 */
export const landingsAtom = atom<Landing[]>([]);

/**
 * The Meteoritical Bulletin seed sites fetched from the service, in globe-ready
 * form. Filled once by `useMetbullSites`; the `MetbullPoints` layer reads it.
 */
export const metbullSitesAtom = atom<MetbullSite[]>([]);

/** A landing currently under the cursor, with the screen position to anchor the
 * tooltip. `null` when nothing is hovered. */
export type HoveredLanding = { landing: Landing; x: number; y: number };
export const hoveredLandingAtom = atom<HoveredLanding | null>(null);
