import * as THREE from "three";
import type { FrameSphere } from "../../state/atoms";

/** Minimum bounding sphere over a set of globe-local points (for camera framing). */
export function frameSphereFromPoints(points: THREE.Vector3[]): FrameSphere {
  const sphere = new THREE.Sphere();
  sphere.setFromPoints(points);
  return {
    center: [sphere.center.x, sphere.center.y, sphere.center.z],
    radius: sphere.radius,
  };
}

/** Sample every vertex from a buffer geometry into scratch vectors. */
export function pointsFromGeometry(geo: THREE.BufferGeometry): THREE.Vector3[] {
  const pos = geo.getAttribute("position");
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < pos.count; i++) {
    out.push(new THREE.Vector3().fromBufferAttribute(pos, i));
  }
  return out;
}
