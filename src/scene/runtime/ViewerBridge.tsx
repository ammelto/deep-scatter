import { useEffect } from "react";
import { useThree } from "@react-three/fiber";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { world } from "../../ecs/core";
import { viewer } from "../../ecs/components";
import { spawnViewer } from "../../ecs/entities";

/**
 * Bridges R3F's camera and default controls into the ECS as the singleton
 * viewer entity, so the tile and fly-to systems can steer them. Renders nothing.
 *
 * `controls` comes from the R3F store, which drei's `<OrbitControls makeDefault>`
 * populates — it starts null and appears a frame later, so we keep the viewer
 * component's `controls` ref in sync as it becomes available.
 */
export function ViewerBridge() {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as OrbitControlsImpl | null;

  // Spawn the viewer keyed only on the camera; controls start null and the sync
  // effect below patches them in (on mount and whenever drei republishes them),
  // so we deliberately don't re-spawn the entity when controls appear.
  useEffect(() => {
    const entity = spawnViewer(camera, null);
    return () => {
      world.destroy(entity);
    };
  }, [camera]);

  // Patch in (or update) the controls once drei publishes them.
  useEffect(() => {
    for (const [, viewerData] of world.view(viewer)) {
      viewerData.controls = controls;
    }
  }, [controls]);

  return null;
}
