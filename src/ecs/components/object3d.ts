import type * as THREE from "three";
import { ComponentStore } from "../core";

/** Generic three.js object handle for any entity in the scene (markers, rings, …). */
export type Object3D = THREE.Object3D;

export const object3d = new ComponentStore<Object3D>("object3d");
