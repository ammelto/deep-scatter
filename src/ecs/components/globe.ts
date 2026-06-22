import type ThreeGlobe from "three-globe";
import { ComponentStore } from "../core";

/** Holds the three-globe object for a globe entity. */
export type Globe = { object: ThreeGlobe };

export const globe = new ComponentStore<Globe>("globe");
