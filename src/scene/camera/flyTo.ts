import type { FlyScene } from "../../state/atoms";
import { flySceneAtom } from "../../state/atoms";
import { store } from "../../state/store";
import type { Landing } from "../../api/landings";
import { setActiveTileSite } from "../basemap/tileSources";
import {
  DIRECT_SWITCH_ARC_UNITS,
  sameTarget,
  surfaceArcUnits,
} from "./siteTransition";

/**
 * Start the scripted camera scene at Step 1 (frame the cone) on any geographic point.
 * The single entry to the scene, so every caller takes the identical path: a
 * landing disc or search pick (`flyToLanding`) and a Meteoritical Bulletin seed
 * site (`MetbullPoints`). `tileSiteId` tags terrain tile requests so the backend
 * links cached tiles to the site; pass null when there's no id to attribute.
 * `cameraFlySystem` clears the tag on exit.
 *
 * Picking a *different* site while already flown in glides straight there when the
 * sites are nearby; otherwise the scene runs a pull-back proportional to their
 * separation (far sites still reset through the globe) before re-entering.
 */
export function flyToSite(
  target: { lat: number; lng: number },
  setFlyScene: (scene: FlyScene) => void,
  tileSiteId: string | null,
  siteName?: string,
): void {
  const current = store.get(flySceneAtom);
  if (current && current.phase !== "exit" && !sameTarget(current.target, target)) {
    if (surfaceArcUnits(current.target, target) < DIRECT_SWITCH_ARC_UNITS) {
      setActiveTileSite(tileSiteId);
      setFlyScene({ target, phase: "cone", siteName });
      return;
    }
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
