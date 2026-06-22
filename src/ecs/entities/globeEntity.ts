import type ThreeGlobe from "three-globe";
import { world } from "../core";
import { globe, name, object3d, spin } from "../components";
import type { Entity } from "../core";

/**
 * Spawns the singleton globe by composing the components that define it:
 * `globe`/`object3d` make it renderable, `spin` lets `rotationSystem` move it,
 * `name` labels it for debugging. There is no "globe entity type" — the globe
 * simply *is* whatever components we attach here, and systems find it by that
 * composition.
 */
export function spawnGlobe(object: ThreeGlobe): Entity {
  const entity = world.create();
  name.set(entity, "globe");
  globe.set(entity, { object });
  object3d.set(entity, object);
  spin.set(entity, { speed: 0 });
  return entity;
}
