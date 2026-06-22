import { registerSystem } from "../core";
import { globeConfigSystem } from "./globeConfigSystem";
import { controlsZoomSystem } from "./controlsZoomSystem";
import { cameraFlySystem } from "./cameraFlySystem";
import { rotationSystem } from "./rotationSystem";
import { tileEngineSystem } from "./tileEngineSystem";

export { runSystems, registerSystem, type System } from "../core";

let booted = false;

/**
 * Register every system exactly once, in execution order. Config systems run
 * first (pull UI state into components), then behaviour systems consume it.
 */
export function bootstrapSystems(): void {
  if (booted) return;
  booted = true;

  registerSystem(globeConfigSystem); // jotai → component data + globe config
  registerSystem(controlsZoomSystem); // camera altitude → drag-orbit speed
  registerSystem(cameraFlySystem); // fly-to target → camera transform
  registerSystem(rotationSystem); // component data → globe transform
  registerSystem(tileEngineSystem); // final camera/globe POV → tile loading
}
