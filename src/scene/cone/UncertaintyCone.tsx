import { useMemo } from "react";
import * as THREE from "three";
import type ThreeGlobe from "three-globe";
import { useAtomValue } from "jotai";
import { flySceneAtom, siteGeometryAtom } from "../../state/atoms";
import {
  CONE_HEIGHT as H,
  CONE_THETA0_DEG,
  CONE_THETA_MAX_DEG,
  CONE_THETA_MIN_DEG,
  coneRimRadius,
} from "./coneModel";

/**
 * The trajectory uncertainty cone, drawn at the active scene's impact site — the
 * very object the synthetic generator samples from (model.md §1, `model/synthetic`).
 *
 * Anchored with its apex at the impact point (the ENU origin), the cone is the
 * bundle of entry rays the meteor could have arrived along: azimuth α sweeps the
 * full circle (the prior is uniform, so this is a surface of revolution about the
 * local vertical) and elevation θ ranges over [θ_min, θ_max] about the mean θ₀.
 * For a fixed θ the rays form a cone opening toward the sky to a rim of radius
 * d = H·cotθ at burst altitude H. We render the mean cone (θ₀) as the headline
 * shape, wrapped in a fainter shell bounded by the θ_min (wide, shallow) and
 * θ_max (narrow, steep) cones, so the elevation spread reads as thickness.
 *
 * Geometry constants (θ bounds, height) come from `coneModel`, which mirrors
 * `model/synthetic/params.py`; the camera scene frames this same cone in Step 2.
 */

const CONE_COLOR = "#ffb300"; // amber, matching the metbull seed-site layer

// +Y is the natural axis of a ConeGeometry; we rotate the group so it aligns with
// the impact site's surface normal (local "up", toward the sky).
const _yAxis = new THREE.Vector3(0, 1, 0);

/**
 * A cone's lateral surface for entry elevation `thetaDeg`: apex at the origin,
 * opening up the +Y axis to a rim of radius d = H·cot(θ) at height H. ConeGeometry
 * puts the apex at +Y and the base at −Y, so we flip it and lift it onto the apex.
 */
function coneSurface(thetaDeg: number): THREE.ConeGeometry {
  const geo = new THREE.ConeGeometry(coneRimRadius(thetaDeg), H, 96, 1, true);
  geo.rotateX(Math.PI); // apex −Y, base +Y
  geo.translate(0, H / 2, 0); // apex at origin, rim at +H
  return geo;
}

/** A horizontal rim ring of radius d = H·cot(θ) at height H, as a line loop. */
function rimRing(thetaDeg: number, segments = 96): THREE.BufferGeometry {
  const d = coneRimRadius(thetaDeg);
  const points: number[] = [];
  for (let i = 0; i < segments; i++) {
    const phi = (i / segments) * Math.PI * 2;
    points.push(Math.cos(phi) * d, H, Math.sin(phi) * d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  return geo;
}

export function UncertaintyCone({ globe }: { globe: ThreeGlobe }) {
  const scene = useAtomValue(flySceneAtom);
  // The fallback: only drawn when no per-site trajectory bundle is loaded (a site
  // without committed geometry, or while its fetch is in flight). When a bundle is
  // present, `TrajectoryBundle` shows the real paths and this stands down.
  const bundle = useAtomValue(siteGeometryAtom);

  // Built once: the cone is a fixed shape (the generator's prior is the same for
  // every seed site), so only the group transform below changes between sites.
  const geo = useMemo(
    () => ({
      mean: coneSurface(CONE_THETA0_DEG),
      wide: coneSurface(CONE_THETA_MIN_DEG), // shallow entry -> widest cone
      narrow: coneSurface(CONE_THETA_MAX_DEG), // steep entry -> narrowest cone
      rimMean: rimRing(CONE_THETA0_DEG),
      rimWide: rimRing(CONE_THETA_MIN_DEG),
      rimNarrow: rimRing(CONE_THETA_MAX_DEG),
    }),
    [],
  );

  // Place the apex on the surface and align +Y with the site's outward normal.
  // getCoords returns globe-local coordinates and this layer is a child of the
  // globe <primitive>, so the cone inherits the globe's rotation and stays pinned.
  const transform = useMemo(() => {
    if (!scene) return null;
    const { x, y, z } = globe.getCoords(scene.target.lat, scene.target.lng, 0);
    const position = new THREE.Vector3(x, y, z);
    const quaternion = new THREE.Quaternion().setFromUnitVectors(
      _yAxis,
      position.clone().normalize(),
    );
    return {
      position: [x, y, z] as [number, number, number],
      quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w] as [
        number,
        number,
        number,
        number,
      ],
    };
  }, [scene, globe]);

  if (!transform || bundle) return null;
  if (scene?.phase === "field") return null;

  return (
    <group position={transform.position} quaternion={transform.quaternion} renderOrder={2}>
      {/* Shell bounds: the θ_min (wide) and θ_max (narrow) cones, faint. */}
      <mesh geometry={geo.wide}>
        <meshBasicMaterial
          color={CONE_COLOR}
          transparent
          opacity={0.08}
          side={THREE.DoubleSide}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <mesh geometry={geo.narrow}>
        <meshBasicMaterial
          color={CONE_COLOR}
          transparent
          opacity={0.08}
          side={THREE.DoubleSide}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      {/* Headline mean cone (θ₀). */}
      <mesh geometry={geo.mean}>
        <meshBasicMaterial
          color={CONE_COLOR}
          transparent
          opacity={0.28}
          side={THREE.DoubleSide}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      {/* Rim rings delineate the spread envelope. */}
      <lineLoop geometry={geo.rimWide}>
        <lineBasicMaterial color={CONE_COLOR} transparent opacity={0.45} toneMapped={false} />
      </lineLoop>
      <lineLoop geometry={geo.rimNarrow}>
        <lineBasicMaterial color={CONE_COLOR} transparent opacity={0.45} toneMapped={false} />
      </lineLoop>
      <lineLoop geometry={geo.rimMean}>
        <lineBasicMaterial color={CONE_COLOR} transparent opacity={0.8} toneMapped={false} />
      </lineLoop>
    </group>
  );
}
