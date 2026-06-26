import * as THREE from "three";
import type { ThreeEvent } from "@react-three/fiber";

// Scratch reused across calls. Picking is synchronous and single-threaded, and the
// disc layers are singletons, so sharing these is safe.
const _instanceMatrix = new THREE.Matrix4();
const _markerCenter = new THREE.Vector3();
const _markerNdc = new THREE.Vector3();
const _right = new THREE.Vector3();
const _edge = new THREE.Vector3();

/**
 * Screen-space hit test for one disc of a surface-tangent instanced layer (the
 * NASA landings, the Meteoritical Bulletin sites). Shared so every such layer
 * picks identically — this is the logic that keeps the pick locked to the *drawn*
 * marker at any zoom or angle (no hover/zoom desync).
 *
 * Two gates, in order:
 *   1. Reject the far hemisphere: an intersection farther than the globe centre is
 *      behind the globe and must not be pickable through it.
 *   2. Accept only when the cursor lies within the marker's *drawn* on-screen
 *      radius. The shader shrinks discs with altitude and a grazing camera
 *      foreshortens them, so comparing world distance would balloon the pick area
 *      zoomed in and collapse it edge-on. We project the marker centre and a point
 *      one disc-radius (`uScaleValue`) to the camera's right, measure their screen
 *      gap as the un-foreshortened drawn radius, and floor it at `minPickPx` so
 *      every marker stays a comfortable click target.
 *
 * Returns the hit `instanceId`, or null when nothing valid is under the cursor.
 */
export function pickInstance(
  event: ThreeEvent<MouseEvent>,
  mesh: THREE.InstancedMesh,
  globeCenter: THREE.Vector3,
  size: { width: number; height: number },
  uScaleValue: number,
  minPickPx: number,
): number | null {
  if (event.instanceId === undefined) return null;
  if (event.distance > event.camera.position.distanceTo(globeCenter)) return null;

  mesh.getMatrixAt(event.instanceId, _instanceMatrix);
  _markerCenter.setFromMatrixPosition(_instanceMatrix).applyMatrix4(mesh.matrixWorld);

  const toPx = (point: { x: number; y: number }) => ({
    x: (point.x * 0.5 + 0.5) * size.width,
    y: (-point.y * 0.5 + 0.5) * size.height,
  });

  const markerPx = toPx(_markerNdc.copy(_markerCenter).project(event.camera));
  // A point one disc-radius to the camera's right; its screen gap from the centre
  // is the marker's drawn (un-foreshortened) on-screen radius.
  _right.setFromMatrixColumn(event.camera.matrixWorld, 0);
  const edgePx = toPx(
    _edge.copy(_markerCenter).addScaledVector(_right, uScaleValue).project(event.camera),
  );
  const drawnRadiusPx = Math.hypot(edgePx.x - markerPx.x, edgePx.y - markerPx.y);
  const pickRadiusPx = Math.max(drawnRadiusPx, minPickPx);

  const cursorPx = toPx(event.pointer);
  if (Math.hypot(cursorPx.x - markerPx.x, cursorPx.y - markerPx.y) > pickRadiusPx) return null;
  return event.instanceId;
}
