import { useEffect } from "react";
import { useFrame } from "@react-three/fiber";
import { bootstrapSystems, runSystems } from "../../ecs/systems";

/**
 * The single heartbeat of the simulation. Lives inside the Canvas so it has
 * access to R3F's render loop, registers the systems once, then ticks them
 * every frame with the delta time. Renders nothing itself.
 */
export function SystemsRunner() {
  useEffect(() => {
    bootstrapSystems();
  }, []);

  useFrame((_, dt) => {
    runSystems(dt);
  });

  return null;
}
