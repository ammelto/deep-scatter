import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type ThreeGlobe from "three-globe";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useAtomValue, useSetAtom } from "jotai";
import { flySceneAtom, metbullSitesAtom, siteFiltersAtom } from "../../state/atoms";
import { metbullMatches } from "../../state/sites";
import { flyToSite } from "../camera/flyTo";
import { pickInstance } from "./pickInstance";

// Geometry/scaling constants mirror LandingPoints so the two layers sit flush on
// the surface and shrink together with zoom; see that file for the rationale.
const MARKER_ALTITUDE = 0.000000001;
const GLOBE_RADIUS = 100;
const DISC_BASE_RADIUS = 1.1;
const SIZE_REF_DISTANCE = 350;
const MIN_DISC_RADIUS = 0.008;
const MAX_DISC_RADIUS = 3.3;

// Screen-space click floor, matching LandingPoints so a metbull disc stays a
// comfortable target at any zoom/angle (see pickInstance for the rationale).
const MIN_PICK_RADIUS_PX = 12;

// Scratch reused each frame; MetbullPoints is a singleton so this is safe.
const _center = new THREE.Vector3();
// +Z is the face normal of a CircleGeometry; we rotate it onto each surface normal.
const _faceNormal = new THREE.Vector3(0, 0, 1);

/**
 * An amber dot ringed in black, so the Meteoritical Bulletin sites read as a
 * distinct layer against the white NASA landing markers while staying legible
 * over any terrain. The material draws the texture unmodified, so the amber core
 * and black ring keep their colours.
 */
function makeCircleTexture(): THREE.Texture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2d canvas context unavailable");
  }
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  // Amber core, a sharp step to an opaque black ring, then a feathered alpha edge.
  gradient.addColorStop(0.0, "rgba(255,179,64,1)");
  gradient.addColorStop(0.4, "rgba(255,179,64,1)");
  gradient.addColorStop(0.42, "rgba(0,0,0,1)");
  gradient.addColorStop(0.78, "rgba(0,0,0,1)");
  gradient.addColorStop(1.0, "rgba(0,0,0,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * The Meteoritical Bulletin seed-sites layer: a toggleable reference cloud of
 * observed falls, drawn as flat discs lying tangent to the globe surface (same
 * instancing + altitude-scaling as `LandingPoints`). These are the very sites the
 * synthetic generator seeds from, so clicking one starts the same scripted camera
 * scene as a NASA landing (`flyToSite`) — zoom in, tilt, and reveal the
 * uncertainty cone (`UncertaintyCone`). Hovering highlights the disc under the
 * cursor. Mounted as a child of the globe `<primitive>` so it inherits the globe's
 * rotation and stays glued to each lat/lng.
 */
export function MetbullPoints({ globe }: { globe: ThreeGlobe }) {
  const allSites = useAtomValue(metbullSitesAtom);
  const filters = useAtomValue(siteFiltersAtom);
  const setFlyScene = useSetAtom(flySceneAtom);

  // The metbull sites that pass the shared filter predicate — the same filters the
  // table applies, so this amber layer and the table stay in lockstep. Everything
  // below indexes this subset so hover/click line up with what the mesh draws.
  const sites = useMemo(
    () => allSites.filter((s) => metbullMatches(s, filters)),
    [allSites, filters],
  );

  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const markerRef = useRef<THREE.Mesh>(null);

  const sprite = useMemo(makeCircleTexture, []);

  // Unit disc; the shader scales it per frame, so the geometry itself is constant.
  const geometry = useMemo(() => new THREE.CircleGeometry(1, 24), []);

  // Drives the per-frame disc radius, shared with the material's shader.
  const uScale = useMemo(() => ({ value: DISC_BASE_RADIUS }), []);

  const material = useMemo(() => {
    const m = new THREE.MeshBasicMaterial({
      map: sprite,
      color: "#ffffff",
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uScale = uScale;
      shader.vertexShader =
        "uniform float uScale;\n" +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\n  transformed *= uScale;",
        );
    };
    return m;
  }, [sprite, uScale]);

  // Place the filtered instances: position on the surface, rotated so the disc lies
  // flat against it. Rebuilt whenever the visible sites change.
  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const unitScale = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < sites.length; i++) {
      const { x, y, z } = globe.getCoords(sites[i].lat, sites[i].lng, MARKER_ALTITUDE);
      position.set(x, y, z);
      quaternion.setFromUnitVectors(_faceNormal, position.clone().normalize());
      matrix.compose(position, quaternion, unitScale);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.count = sites.length;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [sites, globe]);

  // Resize the discs (and the hover marker) by altitude above the surface,
  // matching the landings layer.
  useFrame(() => {
    const dist = camera.position.distanceTo(globe.getWorldPosition(_center));
    const altitude = dist - GLOBE_RADIUS;
    const refAltitude = SIZE_REF_DISTANCE - GLOBE_RADIUS;
    const radius = THREE.MathUtils.clamp(
      (DISC_BASE_RADIUS * altitude) / refAltitude,
      MIN_DISC_RADIUS,
      MAX_DISC_RADIUS,
    );
    uScale.value = radius;
    markerRef.current?.scale.setScalar(radius);
  });

  if (sites.length === 0) return null;

  // Resolve the metbull site under a pointer event via the shared screen-space
  // pick (far-hemisphere reject + drawn-radius gate; see pickInstance).
  const pickSite = (event: ThreeEvent<MouseEvent>) => {
    const mesh = meshRef.current;
    if (!mesh) return null;
    const id = pickInstance(
      event,
      mesh,
      globe.getWorldPosition(_center),
      size,
      uScale.value,
      MIN_PICK_RADIUS_PX,
    );
    return id === null ? null : (sites[id] ?? null);
  };

  // Hover: park the highlight marker on the disc under the cursor (or hide it).
  const handleMove = (event: ThreeEvent<PointerEvent>) => {
    const marker = markerRef.current;
    if (!marker) return;
    const site = pickSite(event);
    if (!site) {
      marker.visible = false;
      return;
    }
    event.stopPropagation();
    const { x, y, z } = globe.getCoords(site.lat, site.lng, MARKER_ALTITUDE);
    marker.position.set(x, y, z);
    marker.visible = true;
  };

  // Click: start the scripted scene at the site, tagging tiles by metbull name.
  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    const site = pickSite(event);
    if (!site) return;
    event.stopPropagation();
    flyToSite({ lat: site.lat, lng: site.lng }, setFlyScene, `metbull:${site.name}`, site.name);
  };

  return (
    <>
      <instancedMesh
        ref={meshRef}
        args={[geometry, material, allSites.length]}
        frustumCulled={false}
        onPointerMove={handleMove}
        onPointerOut={() => {
          if (markerRef.current) markerRef.current.visible = false;
        }}
        onClick={handleClick}
      />
      <mesh ref={markerRef} visible={false}>
        <sphereGeometry args={[1.6, 12, 12]} />
        <meshBasicMaterial color="#ffb300" toneMapped={false} />
      </mesh>
    </>
  );
}
