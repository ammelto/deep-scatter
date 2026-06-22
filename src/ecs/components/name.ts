import { ComponentStore } from "../core";

/** Human-readable label, handy while debugging the world. */
export type Name = string;

export const name = new ComponentStore<Name>("name");
