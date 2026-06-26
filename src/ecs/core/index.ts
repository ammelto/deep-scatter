/**
 * The ECS runtime engine — the generic machinery that powers Deep Scatter's ECS,
 * with no knowledge of any particular component, system, or entity. The actual
 * application content lives one level up in ../components, ../entities, and
 * ../systems and pulls the engine in from here.
 *
 *   - World / world  : entity ids + store registry + composition queries
 *   - ComponentStore : the per-component column mapping entities to data
 *   - Entity         : the bare entity id type
 *   - scheduler      : System type + register/run for the per-frame loop
 */
export { World, world } from "./world";
export { ComponentStore } from "./component";
export type { Entity } from "./entity";
export { registerSystem, runSystems, type System } from "./scheduler";
