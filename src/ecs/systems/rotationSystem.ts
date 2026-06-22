import { world } from "../core";
import { globe, spin } from "../components";

/**
 * Spins anything composed of both a `globe` and a `spin` component. Reads the
 * `spin.speed` set by `globeConfigSystem` and integrates it over the frame delta
 * — classic data-flows-down-through-systems ECS behaviour.
 */
export function rotationSystem(dt: number): void {
  for (const [, globeData, spinData] of world.view(globe, spin)) {
    globeData.object.rotation.y += spinData.speed * dt;
  }
}
