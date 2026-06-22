import { ComponentStore } from "../core";

/** Angular velocity around Y in radians/second, applied by `rotationSystem`. */
export type Spin = { speed: number };

export const spin = new ComponentStore<Spin>("spin");
