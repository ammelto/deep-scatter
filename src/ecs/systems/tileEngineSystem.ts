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
 * The engine handles the *coarse* global basemap (its level tracks camera
 * altitude, capped low during scenes by `globeConfigSystem`). The focused fly-in
 * fidelity is drawn as separate preloaded patches (`SceneBasemapPatches`), so we
 * never force the engine to a high level over a wide view — which would enumerate
 * an unbounded tile grid and lock up the tab.
 */
export function tileEngineSystem(): void {
  const globeMatch = world.first(globe);
  const viewerMatch = world.first(viewer);
  if (!globeMatch || !viewerMatch) return;

  const [, globeData] = globeMatch;
  const [, viewerData] = viewerMatch;
  globeData.object.setPointOfView(viewerData.camera);
}
