import { useEffect } from "react";
import type { PerspectiveCamera } from "three";
import { useAtomValue, useSetAtom } from "jotai";
import {
  flySceneAtom,
  sceneTilesLoadingAtom,
  strewnHeatmapAtom,
  tilesEnabledAtom,
} from "../../state/atoms";
import { world } from "../../ecs/core";
import { viewer } from "../../ecs/components";
import { fieldPreloadPlan } from "../camera/fieldFraming";
import { basemapTileUrl, TILE_MAX_LEVEL } from "./tileSources";
import { patchTiles } from "./tilePatch";

/**
 * Warms the strewn-field basemap tiles ahead of time, so the top-down field view is sharp the
 * instant the user toggles to it instead of streaming in from scratch.
 *
 * The field and cone views both let three-globe's tile engine stream the dark basemap and sharpen
 * with the camera (the normal level-of-detail; see `globeConfigSystem`). The catch is the
 * cone→field re-frame: it pulls the camera from an oblique cone angle up to a top-down crop fitted
 * to the predicted field, so the engine has to fetch a fresh, deep tile set the moment the view
 * flips. Left to itself that streams in visibly *after* the toggle.
 *
 * So once a site is picked (during the cone view) we fire off exactly the tiles that field view
 * will land on — the block covering the field's prob>0 spread at the zoom the engine will settle at
 * (`fieldPreloadPlan`, which mirrors the camera's own framing math). That primes both the browser
 * cache and the backend's Postgres/S3 tile cache, so the engine's requests resolve from cache on
 * the toggle — no Stadia round-trip, no visible stream-in. This is a *cache warm only*: nothing is
 * drawn here (the engine paints the actual tiles), so the deep zoom still follows normal
 * level-of-detail — zooming in past the warmed level just streams sharper tiles like anywhere else.
 *
 * The plan depends on the predicted field, so the warm refines once the heatmap loads (it falls
 * back to the full grid extent until then). The strewn-field loading animation holds until the warm
 * completes (`sceneTilesLoadingAtom`), so the heatmap never settles over a still-loading map.
 * Nothing visual to mount on the globe — this is a behind-the-scenes prefetch — so it renders null.
 */

export function SceneTilePreloader() {
  const scene = useAtomValue(flySceneAtom);
  const tilesEnabled = useAtomValue(tilesEnabledAtom);
  const { heatmap } = useAtomValue(strewnHeatmapAtom);
  const setLoading = useSetAtom(sceneTilesLoadingAtom);

  const lat = scene?.target.lat;
  const lng = scene?.target.lng;
  const siteId = scene?.siteName ?? null;

  // Warm the field tiles when the site (or its predicted field) changes, so they're cached and
  // ready by the time the user toggles to the field view.
  useEffect(() => {
    const camera = world.first(viewer)?.[1].camera as PerspectiveCamera | undefined;
    if (!tilesEnabled || lat === undefined || lng === undefined || !camera) {
      setLoading(false);
      return;
    }

    setLoading(true);
    let cancelled = false;
    const { level, radius } = fieldPreloadPlan(camera, heatmap, lat, TILE_MAX_LEVEL);
    const tiles = patchTiles(lat, lng, level, radius);
    let pending = tiles.length;
    const images: HTMLImageElement[] = [];

    // Each request settles the count whether it loads or errors (a missing tile just streams from
    // the engine later). Once every tile has settled the field map is warm — clear the loading flag.
    const settle = () => {
      if (cancelled) return; // a superseded site's late tiles must not touch the new one's state
      pending--;
      if (pending <= 0) setLoading(false);
    };

    // Fetch as plain images so the browser caches them under the exact URL the tile engine will
    // request — its own loads then resolve from cache instead of hitting Stadia again.
    for (const tile of tiles) {
      const img = new Image();
      img.onload = settle;
      img.onerror = settle;
      img.src = basemapTileUrl(tile.x, tile.y, level, siteId);
      images.push(img);
    }
    if (pending <= 0) setLoading(false);

    return () => {
      cancelled = true;
      // Detach handlers and abort any in-flight loads so a superseded site stops fetching.
      for (const img of images) {
        img.onload = null;
        img.onerror = null;
        img.src = "";
      }
      setLoading(false);
    };
  }, [lat, lng, tilesEnabled, siteId, heatmap, setLoading]);

  return null;
}
