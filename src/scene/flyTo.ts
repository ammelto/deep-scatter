import type { FlyScene } from "../state/atoms";
import type { Landing } from "../api/landings";
import { setActiveTileSite } from "./tileSources";

/**
 * Start the scripted camera scene at Step 1 (zoom in) on any geographic point.
 * The single entry to the scene, so every caller takes the identical path: a
 * landing disc or search pick (`flyToLanding`) and a Meteoritical Bulletin seed
 * site (`MetbullPoints`). `tileSiteId` tags terrain tile requests so the backend
 * links cached tiles to the site; pass null when there's no id to attribute.
 * `cameraFlySystem` clears the tag on exit.
 */
export function flyToSite(
  target: { lat: number; lng: number },
  setFlyScene: (scene: FlyScene) => void,
  tileSiteId: string | null,
  siteName?: string,
): void {
  setActiveTileSite(tileSiteId);
  setFlyScene({ target, phase: "zoom", siteName });
}

/** Fly to a NASA landing, tagging tiles with its id. Thin wrapper over `flyToSite`. */
export function flyToLanding(landing: Landing, setFlyScene: (scene: FlyScene) => void): void {
  flyToSite({ lat: landing.lat, lng: landing.lng }, setFlyScene, landing.id, landing.name);
}
