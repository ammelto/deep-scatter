import { world } from "../core";
import { globe, viewer } from "../components";

/**
 * Feeds the camera point-of-view into three-globe's tile engine every frame.
 * `setPointOfView` recomputes which map tiles are visible from where the camera
 * is (transforming it into the globe's local frame, so it stays correct even
 * while the globe spins). This single call drives tile loading for both manual
 * zoom and the click-to-fly animation. Runs last, after the camera and globe
 * transforms have settled for the frame.
 *
 * The engine's level tracks camera altitude, so it sharpens as the camera descends —
 * through the cone fly-in and the top-down strewn-field view alike (the same level-of-detail
 * the globe view uses). The field view's deep tiles are warmed ahead of the toggle by
 * `SceneTilePreloader`, so they resolve from cache the moment the engine requests them.
 */
export function tileEngineSystem(): void {
  const globeMatch = world.first(globe);
  const viewerMatch = world.first(viewer);
  if (!globeMatch || !viewerMatch) return;

  const [, globeData] = globeMatch;
  const [, viewerData] = viewerMatch;
  globeData.object.setPointOfView(viewerData.camera);
}
