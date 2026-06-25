import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type ThreeGlobe from "three-globe";
import { useFrame, useThree } from "@react-three/fiber";
import { useAtomValue } from "jotai";
import type { Landing, StrewnfieldStone } from "../api/landings";
import { landingsAtom } from "../state/atoms";

// Strewn fields are kilometers across, so this layer is meaningless from orbit
// and would just be a speck. Reveal it only once the camera drops near a site
// (the inverse of AgeBars, which hides on approach). World units; globe r=100.
const GLOBE_RADIUS = 100;
const SHOW_BELOW_ALTITUDE = 40;

// Stones sit a hair above the surface (and the hull a hair above the stones) so
// neither z-fights the tiles nor each other. In globe units 1.0 ≈ the radius.
const STONE_ALTITUDE = 0.0006;
const HULL_ALTITUDE = 0.0009;
const STONE_RADIUS = 0.18; // small amber discs, distinct from the white markers

const STONE_COLOR = "#ffb300";
const HULL_COLOR = "#ff8f00";

// +Z is the face normal of a CircleGeometry; rotate it onto each surface normal.
const _faceNormal = new THREE.Vector3(0, 0, 1);
const _center = new THREE.Vector3();

/** 2D convex hull (Andrew's monotone chain) over [lng, lat] pairs. Returns the
 * hull vertices in order; fewer than 3 input points are returned as-is. Used to
 * trace the outline of a strewn field from its scattered stones. */
function convexHull(points: readonly StrewnfieldStone[]): StrewnfieldStone[] {
  if (points.length < 3) return [...points];
  const pts = [...points].sort((a, b) => a.lng - b.lng || a.lat - b.lat);
  const cross = (o: StrewnfieldStone, a: StrewnfieldStone, b: StrewnfieldStone) =>
    (a.lng - o.lng) * (b.lat - o.lat) - (a.lat - o.lat) * (b.lng - o.lng);
  const half = (src: StrewnfieldStone[]) => {
    const h: StrewnfieldStone[] = [];
    for (const p of src) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
      h.push(p);
    }
    h.pop(); // drop the last point; it's the first of the other half
    return h;
  };
  return [...half(pts), ...half([...pts].reverse())];
}

/**
 * The strewn-field layer: for every landing that carries a mapped strewn field,
 * scatter a small amber disc at each recovered stone and trace a convex-hull
 * outline around them so the fall's footprint reads at a glance. Like the other
 * layers it's a child of the globe `<primitive>`, so it inherits the globe's
 * rotation and pins to each lat/lng via the globe's own `getCoords`.
 *
 * Stones are one InstancedMesh; all hull outlines are one LineSegments. Both are
 * hidden until the camera is close to the surface (see SHOW_BELOW_ALTITUDE).
 */
export function StrewnField({ globe }: { globe: ThreeGlobe }) {
  const landings = useAtomValue(landingsAtom);
  const camera = useThree((s) => s.camera);
  const stonesRef = useRef<THREE.InstancedMesh>(null);
  const hullRef = useRef<THREE.LineSegments>(null);

  // Only landings with a strewn field contribute geometry.
  const fields = useMemo(
    () =>
      landings.filter(
        (l): l is Landing & { strewnfield: NonNullable<Landing["strewnfield"]> } =>
          l.has_strewnfield && l.strewnfield != null && l.strewnfield.stones.length > 0,
      ),
    [landings],
  );

  // Flat list of every stone across all fields, for the instanced discs.
  const stones = useMemo(() => fields.flatMap((f) => f.strewnfield.stones), [fields]);

  const stoneGeometry = useMemo(() => new THREE.CircleGeometry(STONE_RADIUS, 16), []);
  const stoneMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: STONE_COLOR,
        side: THREE.DoubleSide,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
    [],
  );
  const hullMaterial = useMemo(
    () => new THREE.LineBasicMaterial({ color: HULL_COLOR, toneMapped: false }),
    [],
  );

  // Place each stone disc flat on the surface, oriented to the local normal.
  useLayoutEffect(() => {
    const mesh = stonesRef.current;
    if (!mesh) return;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const unitScale = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < stones.length; i++) {
      const { x, y, z } = globe.getCoords(stones[i].lat, stones[i].lng, STONE_ALTITUDE);
      position.set(x, y, z);
      quaternion.setFromUnitVectors(_faceNormal, position.clone().normalize());
      matrix.compose(position, quaternion, unitScale);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.count = stones.length;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [stones, globe]);

  // Build the hull outlines as line segments (a closed loop per field).
  useLayoutEffect(() => {
    const line = hullRef.current;
    if (!line) return;
    const verts: number[] = [];
    for (const field of fields) {
      const hull = convexHull(field.strewnfield.stones);
      if (hull.length < 2) continue;
      for (let i = 0; i < hull.length; i++) {
        const a = hull[i];
        const b = hull[(i + 1) % hull.length];
        const pa = globe.getCoords(a.lat, a.lng, HULL_ALTITUDE);
        const pb = globe.getCoords(b.lat, b.lng, HULL_ALTITUDE);
        verts.push(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z);
      }
    }
    line.geometry.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    line.geometry.computeBoundingSphere();
  }, [fields, globe]);

  // Reveal the whole layer only when the camera is close to the surface.
  useFrame(() => {
    const altitude = camera.position.distanceTo(globe.getWorldPosition(_center)) - GLOBE_RADIUS;
    const near = altitude < SHOW_BELOW_ALTITUDE;
    if (stonesRef.current) stonesRef.current.visible = near;
    if (hullRef.current) hullRef.current.visible = near;
  });

  if (stones.length === 0) return null;

  return (
    <>
      <instancedMesh
        ref={stonesRef}
        args={[stoneGeometry, stoneMaterial, stones.length]}
        frustumCulled={false}
      />
      <lineSegments ref={hullRef} material={hullMaterial} frustumCulled={false}>
        <bufferGeometry />
      </lineSegments>
    </>
  );
}
