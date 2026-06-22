/**
 * Minimal system scheduler. A system is just a function that runs once per
 * frame with the frame delta (seconds). Systems are registered in order and
 * executed in that order every tick by the `<SystemsRunner>` inside the Canvas.
 */
export type System = (dt: number) => void;

const systems: System[] = [];

/** Register a system. Order of registration is the order of execution. */
export function registerSystem(system: System): System {
  systems.push(system);
  return system;
}

/** Run every registered system for this frame. Called from useFrame. */
export function runSystems(dt: number): void {
  for (const system of systems) system(dt);
}
