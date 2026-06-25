import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type ThreeGlobe from "three-globe";
import { useFrame, useThree } from "@react-three/fiber";
import { useAtomValue } from "jotai";
import { landingsAtom, showAgeBarsAtom } from "../state/atoms";

// Bars rise radially from each site; their height encodes the meteorite's age.
// In globe units 1.0 ≈ the globe radius (100, see Globe.tsx).
const BAR_BASE_ALTITUDE = 0.001; // lift the base a hair off the surface
const BAR_RADIUS = 0.3; // column thickness, so bars read as thin spikes from orbit
const BAR_MAX_HEIGHT = 35; // world height of the oldest site's bar (~0.35 R)
const BAR_MIN_HEIGHT = 0.4; // floor so even the youngest sites read as a stub

// The bars are an overview encoding, so they hide once the camera zooms in past
// this altitude above the surface (world units; the globe renders at radius 100).
const GLOBE_RADIUS = 100;
const HIDE_BELOW_ALTITUDE = 60;

// Age is measured against the current year, resolved once at module load.
const CURRENT_YEAR = new Date().getFullYear();

// Ends of the young → old colour ramp (cool to hot).
const YOUNG_COLOR = new THREE.Color("#46c2ff");
const OLD_COLOR = new THREE.Color("#ff4d2e");

// +Y is the axis of the unit column; we rotate it onto each site's surface normal.
const _up = new THREE.Vector3(0, 1, 0);
// Scratch reused each frame; AgeBars is a singleton so this is safe.
const _center = new THREE.Vector3();

/**
 * The age-bars layer. Each dated landing extrudes a vertical column rising along
 * its surface normal, with height proportional to the meteorite's age — older
 * sites get taller bars — normalised so the oldest in the dataset reaches
 * `BAR_MAX_HEIGHT`. A young→old colour ramp reinforces the encoding.
 *
 * Like `LandingPoints`, it's a child of the globe `<primitive>`, so it inherits
 * the globe's rotation and stays glued to each lat/lng (positions come from the
 * globe's own `getCoords`). One InstancedMesh draws every bar in a single call,
 * with fixed world-space heights; the only per-frame work is hiding the whole
 * layer once the camera zooms in (see below).
 */
export function AgeBars({ globe }: { globe: ThreeGlobe }) {
  const landings = useAtomValue(landingsAtom);
  const show = useAtomValue(showAgeBarsAtom);
  const camera = useThree((s) => s.camera);
  const meshRef = useRef<THREE.InstancedMesh>(null);

  // Only sites with a known year can be aged; keep them in a stable order.
  const dated = useMemo(() => landings.filter((l) => l.year != null), [landings]);

  // Unit column with its base at y=0 (translate up by half its height), so scaling
  // Y grows it outward from the surface rather than from its centre.
  const geometry = useMemo(() => {
    const g = new THREE.CylinderGeometry(BAR_RADIUS, BAR_RADIUS, 1, 6);
    g.translate(0, 0.5, 0);
    return g;
  }, []);

  const material = useMemo(() => new THREE.MeshBasicMaterial({ toneMapped: false }), []);

  // Place and colour every instance. Rebuilt only when the dated landings change;
  // `show` toggles visibility on the always-mounted mesh, so no rebuild on toggle.
  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh || dated.length === 0) return;

    // Normalise heights against the oldest site so bars fill a consistent range.
    const maxAge = dated.reduce((m, l) => Math.max(m, CURRENT_YEAR - (l.year ?? CURRENT_YEAR)), 1);

    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const color = new THREE.Color();

    for (let i = 0; i < dated.length; i++) {
      const age = Math.max(0, CURRENT_YEAR - (dated[i].year ?? CURRENT_YEAR));
      const t = age / maxAge;
      const height = BAR_MIN_HEIGHT + t * (BAR_MAX_HEIGHT - BAR_MIN_HEIGHT);

      const { x, y, z } = globe.getCoords(dated[i].lat, dated[i].lng, BAR_BASE_ALTITUDE);
      position.set(x, y, z);
      // Local +Y points along the outward normal (its direction from the centre).
      quaternion.setFromUnitVectors(_up, position.clone().normalize());
      scale.set(1, height, 1);
      matrix.compose(position, quaternion, scale);
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, color.lerpColors(YOUNG_COLOR, OLD_COLOR, t));
    }
    mesh.count = dated.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [dated, globe]);

  // Show the bars only when enabled *and* the camera is in the overview — hide
  // them once it zooms in past HIDE_BELOW_ALTITUDE so they don't tower over a site.
  useFrame(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const altitude = camera.position.distanceTo(globe.getWorldPosition(_center)) - GLOBE_RADIUS;
    mesh.visible = show && altitude > HIDE_BELOW_ALTITUDE;
  });

  if (dated.length === 0) return null;

  return (
    <instancedMesh ref={meshRef} args={[geometry, material, dated.length]} frustumCulled={false} />
  );
}
