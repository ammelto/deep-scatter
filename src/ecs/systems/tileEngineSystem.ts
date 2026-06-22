import { world } from "../core";
import { globe, viewer } from "../components";

/**
 * Feeds the camera point-of-view into three-globe's tile engine every frame.
 * `setPointOfView` recomputes which map tiles are visible from where the camera
 * is (transforming it into the globe's local frame, so it stays correct even
 * while the globe spins). This single call drives tile loading for both manual
 * zoom and the click-to-fly animation. Runs last, after the camera and globe
 * transforms have settled for the frame.
 */
export function tileEngineSystem(): void {
  const globeMatch = world.first(globe);
  const viewerMatch = world.first(viewer);
  if (!globeMatch || !viewerMatch) return;

  const [, globeData] = globeMatch;
  const [, viewerData] = viewerMatch;
  globeData.object.setPointOfView(viewerData.camera);
}
