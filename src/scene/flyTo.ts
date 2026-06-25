import type { FlyScene } from "../state/atoms";
import { flySceneAtom } from "../state/atoms";
import { store } from "../state/store";
import type { Landing } from "../api/landings";
import { setActiveTileSite } from "./tileSources";

/** Two points are the same site when their coordinates coincide (no jump to make). */
function sameTarget(a: { lat: number; lng: number }, b: { lat: number; lng: number }): boolean {
  return Math.abs(a.lat - b.lat) < 1e-9 && Math.abs(a.lng - b.lng) < 1e-9;
}

/**
 * Start the scripted camera scene at Step 1 (frame the cone) on any geographic point.
 * The single entry to the scene, so every caller takes the identical path: a
 * landing disc or search pick (`flyToLanding`) and a Meteoritical Bulletin seed
 * site (`MetbullPoints`). `tileSiteId` tags terrain tile requests so the backend
 * links cached tiles to the site; pass null when there's no id to attribute.
 * `cameraFlySystem` clears the tag on exit.
 *
 * Picking a *different* site while already flown in doesn't cut straight across: the
 * scene first runs its exit pull-back out to the globe — resetting the fly-in — and
 * `cameraFlySystem` re-enters at the new site once that settles (it reads the `next`
 * we stash here). The old site's tile tag is kept until then so tiles aren't
 * retargeted mid-pull-back; `cameraFlySystem` swaps it on re-entry.
 */
export function flyToSite(
  target: { lat: number; lng: number },
  setFlyScene: (scene: FlyScene) => void,
  tileSiteId: string | null,
  siteName?: string,
): void {
  const current = store.get(flySceneAtom);
  if (current && current.phase !== "exit" && !sameTarget(current.target, target)) {
    setFlyScene({ ...current, phase: "exit", next: { target, tileSiteId, siteName } });
    return;
  }
  setActiveTileSite(tileSiteId);
  setFlyScene({ target, phase: "cone", siteName });
}

/** Fly to a NASA landing, tagging tiles with its id. Thin wrapper over `flyToSite`. */
export function flyToLanding(landing: Landing, setFlyScene: (scene: FlyScene) => void): void {
  flyToSite({ lat: landing.lat, lng: landing.lng }, setFlyScene, landing.id, landing.name);
}
