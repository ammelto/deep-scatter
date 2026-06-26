import { Canvas } from "@react-three/fiber";
import { OrbitControls, Stars } from "@react-three/drei";
import { Globe } from "./basemap/Globe";
import { ViewerBridge } from "./runtime/ViewerBridge";
import { SystemsRunner } from "./runtime/SystemsRunner";

/**
 * The root R3F scene. This is the canvas we own end-to-end: lights, background,
 * camera, controls, the globe, and the systems heartbeat. Everything ECS-driven
 * hangs off here, and Drei `<Html>` overlays can be added in-scene later.
 */
export function Scene() {
  return (
    <Canvas camera={{ position: [0, 0, 350], near: 0.1, far: 5000, fov: 50 }}>
      <color attach="background" args={["#05060f"]} />

      <ambientLight intensity={1.2} />
      <directionalLight position={[200, 200, 200]} intensity={1.5} />

      <Stars radius={1200} depth={500} count={6000} factor={24} fade />

      <Globe />

      {/* minDistance just above the radius-100 surface so the camera can dive in
          for high-zoom tiles; makeDefault publishes controls for ViewerBridge. */}
      <OrbitControls
        makeDefault
        enablePan={false}
        zoomSpeed={0.5}
        minDistance={101}
        maxDistance={1200}
      />
      <ViewerBridge />
      <SystemsRunner />
    </Canvas>
  );
}
