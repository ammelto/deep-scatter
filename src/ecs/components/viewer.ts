import type * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { ComponentStore } from "../core";

/**
 * The point of view onto the scene: the render camera and its OrbitControls.
 * Attaching this to an entity lets systems drive the tile engine
 * (`setPointOfView`) and animate the camera (the fly-to). `controls` is null
 * until drei publishes the default controls into the R3F store.
 */
export type Viewer = { camera: THREE.Camera; controls: OrbitControlsImpl | null };

export const viewer = new ComponentStore<Viewer>("viewer");
