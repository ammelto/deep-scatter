import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type ThreeGlobe from "three-globe";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useAtomValue, useSetAtom } from "jotai";
import { flySceneAtom, hoveredLandingAtom, landingsAtom, siteFiltersAtom } from "../../state/atoms";
import type { Landing } from "../../api/landings";
import { landingMatches } from "../../state/sites";
import { flyToLanding } from "../camera/flyTo";
import { pickInstance } from "./pickInstance";

// Sit the discs a hair above the surface so they lie *on* the map without
// z-fighting the tile/globe mesh (polygonOffset on the material does the rest).
// Altitude is in globe-radius units; keep this tiny so markers read as painted
// on the tiles, not hovering above them.
const MARKER_ALTITUDE = 0.0001;

// Disc radius vs. zoom. The markers are flat circles painted on the surface, so a
// fixed world size that reads from orbit (tens of km across) would swallow the
// whole view once you zoom to a site. We scale the radius by the camera's
// *altitude above the surface* (not raw distance), so it shrinks steeply on
// approach — large from space, a tiny pinpoint on the ground — rather than holding
// a constant on-screen size. BASE is the radius at the default view.
const GLOBE_RADIUS = 100; // three-globe renders at radius 100 (see Globe.tsx)
const DISC_BASE_RADIUS = 1.1;
// Ground-truth strewn-field falls draw as a distinct, smaller "X" so they read as
// precise pinpoints (and don't blob together) amid the white landing dots. A
// fraction of the dot radius keeps them legible but unobtrusive.
const CROSS_BASE_RADIUS = DISC_BASE_RADIUS * 0.55;
const SIZE_REF_DISTANCE = 350; // camera distance at the initial view (see Scene)
const MAX_DISC_RADIUS = 3.3;
// Smallest the marker may shrink to, as an *on-screen* size in CSS px. The disc scales
// with altitude so it's a pinpoint on the ground; flooring its *world* size instead
// balloons it when the camera sits right above the surface (the top-down field view),
// painting a fat disc over the heatmap it's meant to sit on. We floor the *screen* size
// like the pick radius does, converting it to a world scale at the current viewing
// distance each frame, so the marker stays a true pinpoint up close yet never vanishes.
// Kept under MIN_PICK_RADIUS_PX so the drawn marker never out-reaches its own pick target.
const MIN_DRAW_PX = 3;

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
 * A white "X" with a black halo, marking a known (ground-truth) strewn-field fall.
 * The two diagonal strokes are drawn black-then-white so the cross reads over any
 * terrain just like the dot markers. Rendered on a square plane (corners included),
 * with a margin so the arms stop short of the marker's pick radius.
 */
function makeCrossTexture(): THREE.Texture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2d canvas context unavailable");
  }
  const margin = size * 0.22;
  const lo = margin;
  const hi = size - margin;
  ctx.lineCap = "round";
  const stroke = (width: number, color: string) => {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(lo, lo);
    ctx.lineTo(hi, hi);
    ctx.moveTo(hi, lo);
    ctx.lineTo(lo, hi);
    ctx.stroke();
  };
  stroke(size * 0.24, "rgba(0,0,0,1)"); // black halo first…
  stroke(size * 0.12, "rgba(255,255,255,1)"); // …then the white core on top
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Build a flat-marker material whose instances scale per frame from a shared
 * uniform (`uScale`), so resizing every disc is a single uniform write rather than
 * rebuilding each instance matrix. The texture is drawn as-authored (`color: #fff`).
 */
function makeMarkerMaterial(sprite: THREE.Texture, uScale: { value: number }) {
  const m = new THREE.MeshBasicMaterial({
    map: sprite,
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
}

// Place every instance of `items` on the surface, rotated so its marker lies flat
// against the globe. Shared by both layers below.
function placeInstances(mesh: THREE.InstancedMesh, items: readonly Landing[], globe: ThreeGlobe) {
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const unitScale = new THREE.Vector3(1, 1, 1);
  for (let i = 0; i < items.length; i++) {
    const { x, y, z } = globe.getCoords(items[i].lat, items[i].lng, MARKER_ALTITUDE);
    position.set(x, y, z);
    // The outward normal at a surface point is just its direction from centre.
    quaternion.setFromUnitVectors(_faceNormal, position.clone().normalize());
    matrix.compose(position, quaternion, unitScale);
    mesh.setMatrixAt(i, matrix);
  }
  mesh.count = items.length;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
}

/**
 * The meteorite landings layer. Each landing is an instance of a flat marker lying
 * tangent to the globe surface (oriented to the local normal), so the markers sit
 * *on* the map rather than billboarding above it. Rendered as a child of the globe
 * `<primitive>`, it inherits the globe's rotation and stays glued to each lat/lng;
 * positions come from the globe's own `getCoords`.
 *
 * Two InstancedMeshes split the draw: ordinary landings are white dots, while the
 * known (ground-truth) strewn-field falls — `has_strewnfield` — are smaller "X"
 * markers so they stand out and pinpoint each site. Each mesh scales its instances
 * via a shader uniform (`uScale`) — one write per frame instead of rebuilding every
 * instance matrix.
 *
 * Hovering a marker writes it (with the cursor position) into `hoveredLandingAtom`
 * for the tooltip; clicking flies the camera to it. We reject intersections on the
 * far hemisphere so markers behind the globe can't be picked through it.
 */
export function LandingPoints({ globe }: { globe: ThreeGlobe }) {
  const landings = useAtomValue(landingsAtom);
  const filters = useAtomValue(siteFiltersAtom);
  const hovered = useAtomValue(hoveredLandingAtom);
  const setHovered = useSetAtom(hoveredLandingAtom);
  const setFlyScene = useSetAtom(flySceneAtom);

  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const dotsRef = useRef<THREE.InstancedMesh>(null);
  const crossesRef = useRef<THREE.InstancedMesh>(null);
  const markerRef = useRef<THREE.Mesh>(null);

  const dotSprite = useMemo(makeCircleTexture, []);
  const crossSprite = useMemo(makeCrossTexture, []);

  // Unit disc for the dots; a unit square (half-extent 1) for the X so the cross
  // arms reach the corners. Both are scaled per frame by the shader, so the
  // geometries themselves are constant.
  const dotGeometry = useMemo(() => new THREE.CircleGeometry(1, 24), []);
  const crossGeometry = useMemo(() => new THREE.PlaneGeometry(2, 2), []);

  // Drives the per-frame marker radius. Shared with each material's shader so
  // updating `.value` resizes every instance with a single uniform write.
  const uScaleDot = useMemo(() => ({ value: DISC_BASE_RADIUS }), []);
  const uScaleCross = useMemo(() => ({ value: CROSS_BASE_RADIUS }), []);

  const dotMaterial = useMemo(
    () => makeMarkerMaterial(dotSprite, uScaleDot),
    [dotSprite, uScaleDot],
  );
  const crossMaterial = useMemo(
    () => makeMarkerMaterial(crossSprite, uScaleCross),
    [crossSprite, uScaleCross],
  );

  // The subsets actually drawn/picked: every landing that passes the shared filter
  // predicate (source, recoverability, mapped strewn field, observed-fall, the data
  // each record carries, and the name search — the same filters the table applies),
  // split into plain dots and the X-marked ground-truth strewn fields. Everything
  // below indexes these subsets (not `landings`) so hover/click stay aligned with
  // what each mesh renders.
  const visible = useMemo(
    () => landings.filter((l) => landingMatches(l, filters)),
    [landings, filters],
  );
  const dots = useMemo(() => visible.filter((l) => !l.has_strewnfield), [visible]);
  const crosses = useMemo(() => visible.filter((l) => l.has_strewnfield), [visible]);

  // Place each subset's instances whenever the visible landings change.
  useLayoutEffect(() => {
    if (dotsRef.current) placeInstances(dotsRef.current, dots, globe);
    if (crossesRef.current) placeInstances(crossesRef.current, crosses, globe);
  }, [dots, crosses, globe]);

  // Local-space position of the hovered point, to anchor the highlight marker.
  const highlightPos = useMemo(() => {
    if (!hovered) return null;
    const { x, y, z } = globe.getCoords(hovered.landing.lat, hovered.landing.lng, MARKER_ALTITUDE);
    return [x, y, z] as const;
  }, [hovered, globe]);

  // Resize the markers (and the hover marker) by altitude above the surface, so they
  // stay visible from orbit and shrink to pinpoints as the camera nears the ground.
  useFrame(() => {
    const dist = camera.position.distanceTo(globe.getWorldPosition(_center));
    const altitude = dist - GLOBE_RADIUS;
    const refAltitude = SIZE_REF_DISTANCE - GLOBE_RADIUS;
    // World scale that renders as MIN_DRAW_PX on screen at the nearest surface point
    // (straight down is the closest a marker can sit, so this floors the focused marker).
    // A world radius r at distance D spans r·height / (2·D·tan(fov/2)) px; invert for r.
    const persp = camera as THREE.PerspectiveCamera;
    const focusDist = Math.max(altitude, MARKER_ALTITUDE);
    const minScale =
      (2 * MIN_DRAW_PX * focusDist * Math.tan(THREE.MathUtils.degToRad(persp.fov) / 2)) /
      size.height;
    uScaleDot.value = THREE.MathUtils.clamp(
      (DISC_BASE_RADIUS * altitude) / refAltitude,
      minScale,
      MAX_DISC_RADIUS,
    );
    uScaleCross.value = THREE.MathUtils.clamp(
      (CROSS_BASE_RADIUS * altitude) / refAltitude,
      minScale,
      MAX_DISC_RADIUS,
    );
    markerRef.current?.scale.setScalar(uScaleDot.value);
  });

  if (landings.length === 0) return null;

  // Resolve the landing under a pointer event via the shared screen-space pick
  // (far-hemisphere reject + drawn-radius gate; see pickInstance). Indexes the
  // subset its mesh draws, so hover/click stay aligned with it.
  const pickLanding = (
    event: ThreeEvent<MouseEvent>,
    mesh: THREE.InstancedMesh | null,
    subset: readonly Landing[],
    uScale: { value: number },
  ) => {
    if (!mesh) return null;
    const id = pickInstance(
      event,
      mesh,
      globe.getWorldPosition(_center),
      size,
      uScale.value,
      MIN_PICK_RADIUS_PX,
    );
    return id === null ? null : (subset[id] ?? null);
  };

  const handleMove =
    (
      mesh: () => THREE.InstancedMesh | null,
      subset: readonly Landing[],
      uScale: { value: number },
    ) =>
    (event: ThreeEvent<PointerEvent>) => {
      const landing = pickLanding(event, mesh(), subset, uScale);
      if (!landing) return;
      event.stopPropagation();
      setHovered({ landing, x: event.nativeEvent.clientX, y: event.nativeEvent.clientY });
    };

  // Clicking a landing starts the scripted camera scene at the cone view; the
  // properties panel's view toggle switches views. The globe no longer auto-rotates,
  // so the point stays put under the camera through the scene.
  const handleClick =
    (
      mesh: () => THREE.InstancedMesh | null,
      subset: readonly Landing[],
      uScale: { value: number },
    ) =>
    (event: ThreeEvent<MouseEvent>) => {
      const landing = pickLanding(event, mesh(), subset, uScale);
      if (!landing) return;
      event.stopPropagation();
      flyToLanding(landing, setFlyScene);
    };

  return (
    <>
      <instancedMesh
        ref={dotsRef}
        args={[dotGeometry, dotMaterial, landings.length]}
        frustumCulled={false}
        onPointerMove={handleMove(() => dotsRef.current, dots, uScaleDot)}
        onPointerOut={() => {
          setHovered(null);
        }}
        onClick={handleClick(() => dotsRef.current, dots, uScaleDot)}
      />
      <instancedMesh
        ref={crossesRef}
        args={[crossGeometry, crossMaterial, landings.length]}
        frustumCulled={false}
        onPointerMove={handleMove(() => crossesRef.current, crosses, uScaleCross)}
        onPointerOut={() => {
          setHovered(null);
        }}
        onClick={handleClick(() => crossesRef.current, crosses, uScaleCross)}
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
