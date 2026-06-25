import { world } from "../core";
import { globe } from "../components";
import { store } from "../../state/store";
import { atmosphereAtom, flySceneAtom, tilesEnabledAtom } from "../../state/atoms";
import { hybridTiles, SCENE_MAX_LEVEL, TILE_MAX_LEVEL } from "../../scene/tileSources";

/**
 * three-globe accepts `null` for `globeTileEngineUrl` to tear the tiles down and
 * re-show the base globe (three-globe.mjs:691), but its shipped typings only
 * declare the URL-function overload. This interface describes the real runtime
 * contract for the calls we drive each frame (the URL clear and the max-level cap).
 */
interface TileEngineToggle {
  globeTileEngineUrl(urlFn: typeof hybridTiles | null): unknown;
  globeTileEngineMaxLevel(level: number): unknown;
}

/**
 * The jotai → ECS bridge. Matches every entity composed of a `globe` component,
 * then writes UI configuration onto it. three-globe is powered by Kapsule, which
 * diffs config props internally, so calling setters every frame is cheap.
 */
export function globeConfigSystem(): void {
  const atmosphere = store.get(atmosphereAtom);
  const tilesEnabled = store.get(tilesEnabledAtom);
  const inScene = store.get(flySceneAtom) !== null;

  for (const [, globeData] of world.view(globe)) {
    // Drive three-globe configuration directly.
    globeData.object.showAtmosphere(atmosphere);
    // Enable/clear the tile engine. Passing null tears the tiles down, leaving
    // the base globe texture; the tileEngineSystem still drives the POV.
    const tileEngine: TileEngineToggle = globeData.object;
    tileEngine.globeTileEngineUrl(tilesEnabled ? hybridTiles : null);
    // Cap the engine to a coarse styled backdrop during a fly-in scene — the focused fidelity is
    // drawn as our own patches (SceneBasemapPatches), so the engine no longer needs to stream a
    // fresh tile set at every level the camera descends through. Off-scene it streams normally.
    tileEngine.globeTileEngineMaxLevel(inScene ? SCENE_MAX_LEVEL : TILE_MAX_LEVEL);
  }
}
