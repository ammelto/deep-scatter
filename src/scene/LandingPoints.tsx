import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type ThreeGlobe from "three-globe";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useAtomValue, useSetAtom } from "jotai";
import {
  flySceneAtom,
  hasStrewnfieldAtom,
  hoveredLandingAtom,
  landingsAtom,
  showPointsAtom,
} from "../state/atoms";
import { flyToLanding } from "./flyTo";
import { pickInstance } from "./pickInstance";

// Sit the discs a hair above the surface so they lie *on* the map without
// z-fighting the tile/globe mesh (polygonOffset on the material does the rest).
// In globe units 1.0 ≈ the globe radius, so this is a few km — flush to the ground.
const MARKER_ALTITUDE = 0.0005;

// Disc radius vs. zoom. The markers are flat circles painted on the surface, so a
// fixed world size that reads from orbit (tens of km across) would swallow the
// whole view once you zoom to a site. We scale the radius by the camera's
// *altitude above the surface* (not raw distance), so it shrinks steeply on
// approach — large from space, a tiny pinpoint on the ground — rather than holding
// a constant on-screen size. BASE is the radius at the default view.
const GLOBE_RADIUS = 100; // three-globe renders at radius 100 (see Globe.tsx)
const DISC_BASE_RADIUS = 1.1;
const SIZE_REF_DISTANCE = 350; // camera distance at the initial view (see Scene)
const MIN_DISC_RADIUS = 0.008;
const MAX_DISC_RADIUS = 3.3;

// Floor for the *on-screen* pick radius, in CSS pixels. The drawn disc shrinks to a
// pinpoint on approach and foreshortens to a sliver at a grazing camera angle, which
// would leave it almost unclickable; a screen-space floor keeps every marker a
// comfortable click target at any zoom or angle. Kept well under the e2e off-marker
// probe distance so a cursor clear of a marker still selects nothing (no desync).
const MIN_PICK_RADIUS_PX = 12;

// Scratch reused each frame; LandingPoints is a singleton so this is safe.
const _center = new THREE.Vector3();
// +Z is the face normal of a CircleGeometry; we rotate it onto each surface normal.
const _faceNormal = new THREE.Vector3(0, 0, 1);

/**
 * A white dot ringed by a stark black border, so a marker stays legible at any
 * zoom and over any terrain (a feathered tint used to wash out against bright
 * deserts and ice). The material draws the texture unmodified (`color: #fff`), so
 * the white core stays white and the black ring stays black.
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
  // White core, a sharp step to an opaque black ring, then a feathered alpha edge.
  gradient.addColorStop(0.0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.4, "rgba(255,255,255,1)");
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
 * The meteorite landings layer. Each landing is an instance of a flat circle disc
 * lying tangent to the globe surface (oriented to the local normal), so the
 * markers sit *on* the map rather than billboarding above it. Rendered as a child
 * of the globe `<primitive>`, it inherits the globe's rotation and stays glued to
 * each lat/lng; positions come from the globe's own `getCoords`.
 *
 * One InstancedMesh draws all ~32k discs in a single call. Their radius scales
 * with camera distance via a shader uniform (`uScale`) — one write per frame
 * instead of rebuilding every instance matrix.
 *
 * Hovering a disc writes it (with the cursor position) into `hoveredLandingAtom`
 * for the tooltip; clicking flies the camera to it. We reject intersections on
 * the far hemisphere so markers behind the globe can't be picked through it.
 */
export function LandingPoints({ globe }: { globe: ThreeGlobe }) {
  const landings = useAtomValue(landingsAtom);
  const show = useAtomValue(showPointsAtom);
  const onlyStrewnfield = useAtomValue(hasStrewnfieldAtom);
  const hovered = useAtomValue(hoveredLandingAtom);
  const setHovered = useSetAtom(hoveredLandingAtom);
  const setFlyScene = useSetAtom(flySceneAtom);

  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const markerRef = useRef<THREE.Mesh>(null);

  const sprite = useMemo(makeCircleTexture, []);

  // Unit disc; the shader scales it per frame, so the geometry itself is constant.
  const geometry = useMemo(() => new THREE.CircleGeometry(1, 24), []);

  // Drives the per-frame disc radius. Shared with the material's shader so updating
  // `.value` resizes every instance with a single uniform write.
  const uScale = useMemo(() => ({ value: DISC_BASE_RADIUS }), []);

  const material = useMemo(() => {
    const m = new THREE.MeshBasicMaterial({
      map: sprite,
      // Draw the sprite as-authored (white dot + black ring); see makeCircleTexture.
      color: "#ffffff",
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      // Lift the discs in the depth buffer so they never z-fight the tiles.
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    // Scale each instance's local geometry by uScale before the instance matrix
    // (which carries only position + surface orientation) places it.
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

  // The subset actually drawn/picked. With the "has strewnfield" filter on, only
  // mapped falls remain; otherwise it's every landing. Everything below indexes
  // `visible` (not `landings`) so hover/click stay aligned with what's rendered.
  const visible = useMemo(
    () => (onlyStrewnfield ? landings.filter((l) => l.has_strewnfield) : landings),
    [landings, onlyStrewnfield],
  );

  // Place every instance: position on the surface, rotated so the disc lies flat
  // against it. Rebuilt when the visible landings change *or* the layer toggles on
  // — the mesh unmounts while hidden (`show` is false), so a fresh mount must
  // repopulate its instance matrices, which `visible`/`globe` alone wouldn't trigger.
  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const unitScale = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < visible.length; i++) {
      const { x, y, z } = globe.getCoords(visible[i].lat, visible[i].lng, MARKER_ALTITUDE);
      position.set(x, y, z);
      // The outward normal at a surface point is just its direction from centre.
      quaternion.setFromUnitVectors(_faceNormal, position.clone().normalize());
      matrix.compose(position, quaternion, unitScale);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.count = visible.length;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [visible, globe, show]);

  // Local-space position of the hovered point, to anchor the highlight marker.
  const highlightPos = useMemo(() => {
    if (!hovered) return null;
    const { x, y, z } = globe.getCoords(hovered.landing.lat, hovered.landing.lng, MARKER_ALTITUDE);
    return [x, y, z] as const;
  }, [hovered, globe]);

  // Resize the discs (and the hover marker) by altitude above the surface, so they
  // stay visible from orbit and shrink to pinpoints as the camera nears the ground.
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

  if (!show || landings.length === 0) return null;

  // Resolve the landing under a pointer event via the shared screen-space pick
  // (far-hemisphere reject + drawn-radius gate; see pickInstance). Indexes
  // `visible`, the subset actually drawn, so hover/click stay aligned with it.
  const pickLanding = (event: ThreeEvent<MouseEvent>) => {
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
    return id === null ? null : (visible[id] ?? null);
  };

  const handleMove = (event: ThreeEvent<PointerEvent>) => {
    const landing = pickLanding(event);
    if (!landing) return;
    event.stopPropagation();
    setHovered({ landing, x: event.nativeEvent.clientX, y: event.nativeEvent.clientY });
  };

  // Clicking a landing starts the scripted camera scene at Step 1 (zoom in); the
  // stepper advances the phases. The globe no longer auto-rotates, so the point
  // stays put under the camera through the scene.
  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    const landing = pickLanding(event);
    if (!landing) return;
    event.stopPropagation();
    flyToLanding(landing, setFlyScene);
  };

  return (
    <>
      <instancedMesh
        ref={meshRef}
        args={[geometry, material, landings.length]}
        frustumCulled={false}
        onPointerMove={handleMove}
        onPointerOut={() => {
          setHovered(null);
        }}
        onClick={handleClick}
      />
      {highlightPos && (
        <mesh ref={markerRef} position={highlightPos}>
          <sphereGeometry args={[1.6, 12, 12]} />
          <meshBasicMaterial color="#ffffff" toneMapped={false} />
        </mesh>
      )}
    </>
  );
}
