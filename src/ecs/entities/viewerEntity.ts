import type * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { world } from "../core";
import { name, viewer } from "../components";
import type { Entity } from "../core";

/**
 * Spawns the singleton viewer — the camera + controls the tile and fly-to
 * systems steer. Like the globe, it has no "type"; it simply *is* the `viewer`
 * component (plus a `name` for debugging). `ViewerBridge` owns its lifecycle.
 */
export function spawnViewer(camera: THREE.Camera, controls: OrbitControlsImpl | null): Entity {
  const entity = world.create();
  name.set(entity, "viewer");
  viewer.set(entity, { camera, controls });
  return entity;
}
