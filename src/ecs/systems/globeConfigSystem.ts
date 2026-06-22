import { world } from "../core";
import { globe, spin } from "../components";
import { store } from "../../state/store";
import {
  atmosphereAtom,
  autoRotateAtom,
  rotateSpeedAtom,
  tilesEnabledAtom,
} from "../../state/atoms";
import { hybridTiles } from "../../scene/tileSources";

/**
 * three-globe accepts `null` for `globeTileEngineUrl` to tear the tiles down and
 * re-show the base globe (three-globe.mjs:691), but its shipped typings only
 * declare the URL-function overload. This interface describes the real runtime
 * contract for the one call that needs the clearing behaviour.
 */
interface TileEngineToggle {
  globeTileEngineUrl(urlFn: typeof hybridTiles | null): unknown;
}

/**
 * The jotai → ECS bridge. Matches every entity composed of *both* a `globe` and
 * a `spin` component, then writes UI configuration onto them. three-globe is
 * powered by Kapsule, which diffs config props internally, so calling setters
 * every frame is cheap.
 */
export function globeConfigSystem(): void {
  const autoRotate = store.get(autoRotateAtom);
  const rotateSpeed = store.get(rotateSpeedAtom);
  const atmosphere = store.get(atmosphereAtom);
  const tilesEnabled = store.get(tilesEnabledAtom);

  for (const [, globeData, spinData] of world.view(globe, spin)) {
    // Drive the data component that rotationSystem consumes.
    spinData.speed = autoRotate ? rotateSpeed : 0;
    // Drive three-globe configuration directly.
    globeData.object.showAtmosphere(atmosphere);
    // Enable/clear the tile engine. Passing null tears the tiles down, leaving
    // the base globe texture; the tileEngineSystem still drives the POV.
    const tileEngine: TileEngineToggle = globeData.object;
    tileEngine.globeTileEngineUrl(tilesEnabled ? hybridTiles : null);
  }
}
