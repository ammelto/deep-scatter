import { world } from "../core";
import { globe } from "../components";
import { store } from "../../state/store";
import { atmosphereAtom, tilesEnabledAtom } from "../../state/atoms";
import { hybridTiles } from "../../scene/basemap/tileSources";

/**
 * three-globe accepts `null` for `globeTileEngineUrl` to tear the tiles down and
 * re-show the base globe (three-globe.mjs:691), but its shipped typings only
 * declare the URL-function overload. This interface describes the real runtime
 * contract for the call we drive each frame (the URL clear).
 */
interface TileEngineToggle {
  globeTileEngineUrl(urlFn: typeof hybridTiles | null): unknown;
}

/**
 * The jotai → ECS bridge. Matches every entity composed of a `globe` component,
 * then writes UI configuration onto it. three-globe is powered by Kapsule, which
 * diffs config props internally, so calling setters every frame is cheap.
 */
export function globeConfigSystem(): void {
  const atmosphere = store.get(atmosphereAtom);
  const tilesEnabled = store.get(tilesEnabledAtom);

  for (const [, globeData] of world.view(globe)) {
    // Drive three-globe configuration directly.
    globeData.object.showAtmosphere(atmosphere);
    // Enable/clear the tile engine. Passing null tears the tiles down, leaving
    // the base globe texture; the tileEngineSystem still drives the POV. Every state — the
    // globe view, the cone fly-in, and the top-down field view alike — lets the engine sharpen
    // with the camera, so tiles scale through the normal level-of-detail as the user zooms.
    const tileEngine: TileEngineToggle = globeData.object;
    tileEngine.globeTileEngineUrl(tilesEnabled ? hybridTiles : null);
  }
}
