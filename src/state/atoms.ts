import { atom } from "jotai";
import type { Landing } from "../api/landings";
import type { MetbullSite } from "../api/metbull";
import type { Heatmap, SiteGeometry } from "../api/siteGeometry";
import { NO_SITE_FILTERS, type SiteFilters } from "./sites";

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

/**
 * The atmospheric glow shell around the globe. Always on (`globeConfigSystem`
 * reads it each frame); there is no longer a UI toggle for it.
 */
export const atmosphereAtom = atom(true);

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
 * The active search + filter state for the site table. Both the table and the
 * globe marker layers read it and apply the same predicate (`siteMatches` /
 * `landingMatches` / `metbullMatches`), so the two always show the same subset:
 * narrowing by source, recoverability, a mapped strewn field, observed-fall, the
 * data each record carries, or the name search subsets the globe in lockstep.
 */
export const siteFiltersAtom = atom<SiteFilters>(NO_SITE_FILTERS);

/**
 * Phases of the scripted camera scene started by clicking a landing, switched by
 * the properties panel's view toggle:
 *   - "cone": Step 1 — tilt to the low, oblique azimuth view that frames the
 *     uncertainty cone and its parameter labels.
 *   - "field": Step 2 — rise to a birds-eye, straight-down view over the
 *     predicted strewn-field heatmap (the cone fades back; the heatmap is the
 *     focus and the camera anchor).
 *   - "exit": pull back out to the globe, then end the scene.
 */
export type FlyPhase = "cone" | "field" | "exit";

/**
 * The active camera scene, or `null` when idle. `cameraFlySystem` reads `phase`
 * to pick the destination and drives the camera there; the properties panel's view
 * toggle sets the phase (cone ⇄ field, close: →exit). Each phase eases in then *settles*, so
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
  // A site picked *while this scene was still flown in*. Set by `flyToSite` when the
  // user selects a different site mid-scene: the scene runs a pull-back proportional
  // to how far the new site is (nearby sites stay close; far ones reset through the
  // globe), and `cameraFlySystem` re-enters at this pending site once that settles.
  next?: PendingSite;
};
/** A site queued to fly into after the current scene's exit pull-back completes. */
export type PendingSite = {
  target: { lat: number; lng: number };
  tileSiteId: string | null;
  siteName?: string;
};
export const flySceneAtom = atom<FlyScene | null>(null);

/**
 * Whether the mobile bottom sheet is expanded to its full-screen `list` detent, so it covers
 * the whole viewport. Published by `MobileDrawer`; read by the fixed `ExitButton` so it hides
 * itself when the sheet would otherwise overlap it. Always `false` on desktop (no drawer).
 */
export const drawerCoversScreenAtom = atom(false);

/**
 * Whether the active scene's camera has finished easing into its current phase and handed
 * control back to the user (orbit/zoom/pan) — published every frame by `cameraFlySystem`.
 * `false` while a phase tweens (the initial cone dive, a view toggle, the exit pull-back) and
 * `true` once it settles; `false` when no scene is running. `StrewnHeatmap` reads it so its
 * loading overlay keeps animating until *both* the fly-in has settled and the prediction is in.
 */
export const cameraSettledAtom = atom(false);

/**
 * The framing sphere of the active scene's trajectory bundle, in globe-local
 * coordinates — published by `SiteConeWedge` once its geometry loads and read
 * by `cameraFlySystem` so the cone framing (Step 1, and the Step 2 top-down)
 * fits the *actual* bundle (paths + ellipse), whatever its size. `null` falls
 * back to the static prior-cone bounds in Step 1.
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
 * The predicted strewn-field heatmap for the active site, fetched on its own
 * longer-running request (inference can be slow). `StrewnHeatmap` owns the fetch and
 * publishes status here; it renders the overlay when `ready`, and `PropertiesPanel`
 * reads `status` to show a loading / unavailable indicator:
 *   - "idle": no recoverable site selected (nothing to predict).
 *   - "loading": the heatmap request is in flight (show the spinner).
 *   - "ready": `heatmap` is populated and painted on the globe.
 *   - "unavailable": inference was asked but failed (e.g. the Space is down).
 */
export type HeatmapStatus = "idle" | "loading" | "ready" | "unavailable";
export type StrewnHeatmapState = { status: HeatmapStatus; heatmap: Heatmap | null };
export const strewnHeatmapAtom = atom<StrewnHeatmapState>({ status: "idle", heatmap: null });

/**
 * Whether the active site's deep strewn-field basemap tiles are still being warmed.
 * `SceneTilePreloader` owns this: when a site is picked (during the cone view) it prefetches the
 * block of deep tiles the top-down field view will land on — priming the browser + backend caches
 * so the tile engine paints them instantly on toggle rather than streaming them in. It flips the
 * flag true when a site is picked and back to false once every tile has settled (or immediately,
 * when tiles are off). `StrewnHeatmap` holds its loading animation — and `PropertiesPanel` its
 * "predicting" indicator — until both the predicted field *and* this imagery are in, so the heatmap
 * never settles over a blank, still-loading map even when inference returns first. Default `false`:
 * nothing to wait on.
 */
export const sceneTilesLoadingAtom = atom(false);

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
