import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type ThreeGlobe from "three-globe";
import { useAtomValue, useSetAtom } from "jotai";
import { fetchSiteGeometry } from "../api/siteGeometry";
import { flySceneAtom, frameSphereAtom, siteGeometryAtom } from "../state/atoms";
import { CONE_THETA_MAX_DEG, CONE_THETA_MIN_DEG } from "./coneModel";
import {
  azimuthDir,
  enuToLocal,
  flightDir,
  GLOBE_RADIUS,
  METERS_TO_UNITS,
  tangentFrame,
  type Frame,
} from "./enuFrame";
import { WedgeAnnotations } from "./WedgeAnnotations";

// Lift the ground overlays a hair above the surface so they don't z-fight the tiles.
const LIFT_M = 80;
const STONE_RADIUS = 0.004; // world units; a small disc per recovered fragment
const APEX_MARKER_RADIUS = 0.014;
const RAY_EXTENT_PAD = 1.12; // draw the wedge/axis a touch past the farthest stone

export const LABEL_COLOR = "#ffd400"; // the label azimuth ray + wedge (what y says)
export const AXIS_COLOR = "#36e3ff"; // the scatter's PCA major axis (what X says)
const APEX_COLOR = "#ffffff";

// Mass→colour ramp (small, cool → large, warm) over the log-mass prior
// (params.py m_min/m_max = 1e-2…1e2 kg); heavy stones land down-range.
const SMALL_COLOR = new THREE.Color("#46b1ff");
const LARGE_COLOR = new THREE.Color("#ff5a36");
const NULL_MASS_COLOR = new THREE.Color("#9aa0a6"); // dropped-mass record (§8)
const LOG_M_MIN = Math.log10(0.01);
const LOG_M_MAX = Math.log10(100);

const _faceNormal = new THREE.Vector3(0, 0, 1); // CircleGeometry face normal
const _v = new THREE.Vector3();

function massColor(massKg: number | null, out: THREE.Color): THREE.Color {
  if (massKg === null || !Number.isFinite(massKg)) return out.copy(NULL_MASS_COLOR);
  const t = THREE.MathUtils.clamp((Math.log10(massKg) - LOG_M_MIN) / (LOG_M_MAX - LOG_M_MIN), 0, 1);
  return out.lerpColors(SMALL_COLOR, LARGE_COLOR, t);
}

// Entry-elevation range the trajectory wedge sweeps through in Z. Same prior the
// fallback `UncertaintyCone` draws (θ_min shallow … θ_max steep), so the per-site
// wedge and the prior cone read as the same elevation spread.
export const WEDGE_THETA_MIN_DEG = CONE_THETA_MIN_DEG;
export const WEDGE_THETA_MAX_DEG = CONE_THETA_MAX_DEG;
const WEDGE_EL_SEGMENTS = 16;

/**
 * The 3D trajectory wedge: the bundle of entry rays the meteor could have arrived
 * along, anchored at the apex. The flat ground sector (azimuth α ± Δ — what the
 * label `y` pins) is expanded in Z across the entry-elevation prior
 * [θ_min, θ_max], so the solid angle of all possible flight paths reads as a
 * volume rising off the ground rather than a ground fan. Returns the boundary
 * surfaces (`volume`), the wireframe `edges` that outline it, and the outer rim
 * points (`outer`) so the camera can frame the raised shape.
 */
function trajectoryWedge(
  frame: Frame,
  apex: THREE.Vector3,
  azimuthDeg: number,
  azHalfDeg: number,
  radius: number,
) {
  const azSeg = Math.max(2, Math.ceil(azHalfDeg)); // ~2° of azimuth per step
  const elSeg = WEDGE_EL_SEGMENTS;

  // Grid of ray tips at slant `radius` from the apex: columns sweep azimuth
  // α ± Δ, rows sweep elevation θ_min … θ_max.
  const grid: THREE.Vector3[][] = [];
  for (let i = 0; i <= azSeg; i++) {
    const a = azimuthDeg - azHalfDeg + (2 * azHalfDeg * i) / azSeg;
    const col: THREE.Vector3[] = [];
    for (let j = 0; j <= elSeg; j++) {
      const th = WEDGE_THETA_MIN_DEG + ((WEDGE_THETA_MAX_DEG - WEDGE_THETA_MIN_DEG) * j) / elSeg;
      col.push(apex.clone().addScaledVector(flightDir(frame, a, th), radius));
    }
    grid.push(col);
  }

  const tris: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) =>
    tris.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  // Outer curved patch (the "sky window" the rays sweep across).
  for (let i = 0; i < azSeg; i++) {
    for (let j = 0; j < elSeg; j++) {
      tri(grid[i][j], grid[i + 1][j], grid[i + 1][j + 1]);
      tri(grid[i][j], grid[i + 1][j + 1], grid[i][j + 1]);
    }
  }
  // Azimuth side walls (α ± Δ): apex fans up the elevation edges.
  for (let j = 0; j < elSeg; j++) {
    tri(apex, grid[0][j], grid[0][j + 1]);
    tri(apex, grid[azSeg][j + 1], grid[azSeg][j]);
  }
  // Elevation end caps (θ_min floor, θ_max roof): apex fans across the azimuth edges.
  for (let i = 0; i < azSeg; i++) {
    tri(apex, grid[i + 1][0], grid[i][0]);
    tri(apex, grid[i][elSeg], grid[i + 1][elSeg]);
  }
  const volume = new THREE.BufferGeometry();
  volume.setAttribute("position", new THREE.Float32BufferAttribute(tris, 3));

  // Wireframe: the four apex→corner rays plus the outer rim arcs.
  const seg: number[] = [];
  const link = (a: THREE.Vector3, b: THREE.Vector3) => seg.push(a.x, a.y, a.z, b.x, b.y, b.z);
  for (const c of [grid[0][0], grid[azSeg][0], grid[0][elSeg], grid[azSeg][elSeg]]) {
    link(apex, c);
  }
  for (let i = 0; i < azSeg; i++) {
    link(grid[i][0], grid[i + 1][0]); // θ_min rim arc
    link(grid[i][elSeg], grid[i + 1][elSeg]); // θ_max rim arc
  }
  for (let j = 0; j < elSeg; j++) {
    link(grid[0][j], grid[0][j + 1]); // α−Δ side arc
    link(grid[azSeg][j], grid[azSeg][j + 1]); // α+Δ side arc
  }
  const edges = new THREE.BufferGeometry();
  edges.setAttribute("position", new THREE.Float32BufferAttribute(seg, 3));

  return { volume, edges, outer: grid.flat() };
}

function lineThrough(a: THREE.Vector3, b: THREE.Vector3, color: string): THREE.Line {
  const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
  return new THREE.Line(geo, new THREE.LineBasicMaterial({ color, toneMapped: false }));
}

// Plausible incoming trajectories, extended beyond the wedge into space as
// gravity-curved arc lines (globe.gl-style, but built directly — three-globe's own
// arcs layer only connects two *surface* points). Each arc is the meteor's entry
// path run in reverse: launched from the apex along a wedge direction and
// integrated outward under Earth's gravity (centre = the globe-local origin), so it
// bends exactly the way a body falling toward Earth would.
//
// The bend is only legible at Earth-radius scale, so the speed is a deliberate
// visualisation choice — a hair above surface escape velocity for a pronounced
// curve — not the meteor's true tens of km/s, at which the arc would read straight.
// Orbit *shape* depends only on the speed-to-escape ratio, so GM is arbitrary.
const ARC_GM = 1;
const ARC_SPEED_RATIO = 1.25; // |v₀| / surface escape velocity; lower ⇒ more curved
const ARC_MAX_RADIUS = GLOBE_RADIUS * 2.6; // stop ~1.6 Earth radii above the surface
const ARC_MAX_STEPS = 220;
const ARC_DT = 11;
const ARC_AZ_SAMPLES = 3; // arcs sampled across the azimuth wedge α ± Δ (≥ 2)
const ARC_EL_SAMPLES = 3; // arcs sampled across the elevation prior θ_min … θ_max (≥ 2)
const ARC_NEAR_COLOR = new THREE.Color(LABEL_COLOR); // bright at the apex…
const ARC_FAR_COLOR = new THREE.Color("#16245c"); // …fading into space

const _acc = new THREE.Vector3();
const _sum = new THREE.Vector3();

/** Inverse-square gravitational acceleration toward the globe-local origin. */
function gravityAccel(pos: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const r = pos.length();
  return out.copy(pos).multiplyScalar(-ARC_GM / (r * r * r));
}

/**
 * One gravity-curved trajectory arc from `apex` outward along unit `dir`,
 * integrated with velocity Verlet (stable under an inverse-square field). Coloured
 * with a vertex gradient so it glows at the apex and fades into space.
 */
function gravityArc(apex: THREE.Vector3, dir: THREE.Vector3): THREE.Line {
  const vEsc = Math.sqrt((2 * ARC_GM) / apex.length());
  const pos = apex.clone();
  const vel = dir.clone().multiplyScalar(ARC_SPEED_RATIO * vEsc);
  const acc = gravityAccel(pos, new THREE.Vector3());
  const points: THREE.Vector3[] = [pos.clone()];
  for (let i = 0; i < ARC_MAX_STEPS; i++) {
    pos.addScaledVector(vel, ARC_DT).addScaledVector(acc, 0.5 * ARC_DT * ARC_DT);
    const newAcc = gravityAccel(pos, _acc);
    vel.addScaledVector(_sum.copy(acc).add(newAcc), 0.5 * ARC_DT);
    acc.copy(newAcc);
    points.push(pos.clone());
    if (pos.length() > ARC_MAX_RADIUS) break;
  }

  const geo = new THREE.BufferGeometry().setFromPoints(points);
  const cols: number[] = [];
  const c = new THREE.Color();
  for (let i = 0; i < points.length; i++) {
    c.copy(ARC_NEAR_COLOR).lerp(ARC_FAR_COLOR, i / (points.length - 1));
    cols.push(c.r, c.g, c.b);
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
  return new THREE.Line(
    geo,
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.6,
      toneMapped: false,
    }),
  );
}

/** A fan of gravity arcs sampling the wedge's azimuth × elevation extent. */
function trajectoryArcs(
  frame: Frame,
  apex: THREE.Vector3,
  azimuthDeg: number,
  azHalfDeg: number,
): THREE.Line[] {
  const arcs: THREE.Line[] = [];
  for (let i = 0; i < ARC_AZ_SAMPLES; i++) {
    const a = azimuthDeg - azHalfDeg + (2 * azHalfDeg * i) / (ARC_AZ_SAMPLES - 1);
    for (let j = 0; j < ARC_EL_SAMPLES; j++) {
      const th =
        WEDGE_THETA_MIN_DEG +
        ((WEDGE_THETA_MAX_DEG - WEDGE_THETA_MIN_DEG) * j) / (ARC_EL_SAMPLES - 1);
      arcs.push(gravityArc(apex, flightDir(frame, a, th)));
    }
  }
  return arcs;
}

/**
 * Tier-2 field sanity check (model.md §9/§10). For the selected site, draw one
 * representative resolvable field: its recovered, mass-sorted stone scatter (the
 * features `X`) overlaid with the label's entry-azimuth ray and the 3D trajectory
 * wedge (the label `y`) and the scatter's own PCA major axis. The wedge is the
 * azimuth sector α ± Δ swept up through the entry-elevation prior, so it reads as
 * the solid angle of every flight path the meteor could have arrived along. The
 * check you eyeball: the yellow label ray/wedge lines up with the cyan scatter
 * axis, and stones grade heavy (warm) toward one end — i.e. the azimuth the model
 * will learn is consistent with the field.
 *
 * Owns the on-demand fetch (keyed by the active scene's `siteName`), publishes the
 * geometry to `siteGeometryAtom` (so `UncertaintyCone` stands down) and the field's
 * bounding sphere to `frameSphereAtom` (so Step-2 framing fits it). Mounted inside
 * the globe `<primitive>`, so it inherits the globe's rotation.
 */
export function TierTwoField({ globe }: { globe: ThreeGlobe }) {
  const scene = useAtomValue(flySceneAtom);
  const geometry = useAtomValue(siteGeometryAtom);
  const setGeometry = useSetAtom(siteGeometryAtom);
  const setFrame = useSetAtom(frameSphereAtom);
  const scatterRef = useRef<THREE.InstancedMesh>(null);

  const siteName = scene?.siteName;

  useEffect(() => {
    if (!siteName) {
      setGeometry(null);
      return;
    }
    const controller = new AbortController();
    fetchSiteGeometry(siteName, controller.signal)
      .then((g) => {
        setGeometry(g);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          console.error("site geometry fetch failed", err);
          setGeometry(null);
        }
      });
    return () => {
      controller.abort();
    };
  }, [siteName, setGeometry]);

  const stoneGeometry = useMemo(() => new THREE.CircleGeometry(STONE_RADIUS, 14), []);

  const built = useMemo(() => {
    if (!geometry) return null;
    const sf = geometry.sample_field;
    const frame = tangentFrame(globe, geometry.origin.lat, geometry.origin.lng);
    const apex = enuToLocal(frame, 0, 0, LIFT_M);

    // Stone positions (globe-local) + per-stone mass colour, and the field extent.
    const positions: THREE.Vector3[] = [];
    const colors: THREE.Color[] = [];
    let maxDist = 0;
    for (const [e, n, m] of sf.landings) {
      positions.push(enuToLocal(frame, e, n, LIFT_M));
      colors.push(massColor(m, new THREE.Color()));
      maxDist = Math.max(maxDist, Math.hypot(e, n));
    }
    const radius = maxDist * METERS_TO_UNITS * RAY_EXTENT_PAD || 0.2;

    // Label azimuth ray (α, up-range), drawn on the ground so its alignment with
    // the scatter axis stays readable; the 3D wedge rises off it.
    const rayEnd = apex.clone().addScaledVector(azimuthDir(frame, sf.alpha_deg), radius);
    const ray = lineThrough(apex, rayEnd, LABEL_COLOR);

    // The 3D trajectory wedge (azimuth α ± Δ swept up through the elevation prior)
    // and the headline mean flight path at the field's own entry elevation θ — the
    // most likely path inside that bundle.
    const wedge = trajectoryWedge(frame, apex, sf.alpha_deg, sf.wedge_halfwidth_deg, radius);
    const headTheta = THREE.MathUtils.clamp(sf.theta_deg, WEDGE_THETA_MIN_DEG, WEDGE_THETA_MAX_DEG);
    const headEnd = apex.clone().addScaledVector(flightDir(frame, sf.alpha_deg, headTheta), radius);
    const headline = lineThrough(apex, headEnd, LABEL_COLOR);

    // Plausible paths extended beyond the wedge: gravity-curved arcs into space,
    // sampling the same azimuth × elevation spread. Best seen on zoom-out — at
    // Earth scale they fan off the site like incoming meteor trajectories.
    const arcs = trajectoryArcs(frame, apex, sf.alpha_deg, sf.wedge_halfwidth_deg);

    // Scatter principal axis (bearing, both directions) — what `X` says.
    const axisDir = azimuthDir(frame, sf.bearing_deg);
    const axis = lineThrough(
      apex.clone().addScaledVector(axisDir, -radius),
      apex.clone().addScaledVector(axisDir, radius),
      AXIS_COLOR,
    );

    // Bounding sphere over the stones + the raised wedge rim for the camera to frame.
    // The arcs are deliberately left out — they reach Earth-radius scale and would
    // blow up the close field framing.
    const all = [...positions, apex, rayEnd, ...wedge.outer];
    const center = new THREE.Vector3();
    for (const p of all) center.add(p);
    center.multiplyScalar(1 / all.length);
    let r = 0;
    for (const p of all) r = Math.max(r, _v.copy(p).sub(center).length());

    return {
      positions,
      colors,
      field: sf,
      frame,
      apex,
      ray,
      headline,
      wedge,
      axis,
      arcs,
      center,
      radius: r,
      rayRadius: radius,
    };
  }, [geometry, globe]);

  // Place the scatter instances (position + mass colour).
  useLayoutEffect(() => {
    const mesh = scatterRef.current;
    if (!mesh || !built) return;
    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const unit = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < built.positions.length; i++) {
      const p = built.positions[i];
      quaternion.setFromUnitVectors(_faceNormal, p.clone().normalize());
      matrix.compose(p, quaternion, unit);
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, built.colors[i]);
    }
    mesh.count = built.positions.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [built]);

  useEffect(() => {
    if (!built) {
      setFrame(null);
      return;
    }
    setFrame({ center: [built.center.x, built.center.y, built.center.z], radius: built.radius });
  }, [built, setFrame]);

  useEffect(() => {
    if (!built) return;
    return () => {
      built.ray.geometry.dispose();
      (built.ray.material as THREE.Material).dispose();
      built.headline.geometry.dispose();
      (built.headline.material as THREE.Material).dispose();
      built.axis.geometry.dispose();
      (built.axis.material as THREE.Material).dispose();
      built.wedge.volume.dispose();
      built.wedge.edges.dispose();
      for (const arc of built.arcs) {
        arc.geometry.dispose();
        (arc.material as THREE.Material).dispose();
      }
    };
  }, [built]);

  if (!built) return null;

  return (
    <group>
      <instancedMesh
        ref={scatterRef}
        args={[stoneGeometry, undefined, built.positions.length]}
        frustumCulled={false}
      >
        <meshBasicMaterial
          side={THREE.DoubleSide}
          toneMapped={false}
          polygonOffset
          polygonOffsetFactor={-4}
          polygonOffsetUnits={-4}
        />
      </instancedMesh>

      {/* The 3D trajectory wedge: translucent volume of all possible flight paths,
          outlined by its rim/ray wireframe. */}
      <mesh geometry={built.wedge.volume} renderOrder={2}>
        <meshBasicMaterial
          color={LABEL_COLOR}
          transparent
          opacity={0.1}
          side={THREE.DoubleSide}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <lineSegments geometry={built.wedge.edges} renderOrder={3}>
        <lineBasicMaterial color={LABEL_COLOR} transparent opacity={0.5} toneMapped={false} />
      </lineSegments>

      <primitive object={built.axis} />
      <primitive object={built.ray} />
      <primitive object={built.headline} />

      {/* Plausible incoming trajectories arcing out into space. */}
      {built.arcs.map((arc, i) => (
        <primitive key={i} object={arc} />
      ))}

      <mesh position={built.apex}>
        <sphereGeometry args={[APEX_MARKER_RADIUS, 16, 16]} />
        <meshBasicMaterial color={APEX_COLOR} toneMapped={false} />
      </mesh>

      {/* Measurements painted onto the wedge: azimuth / ±Δ / elevation arcs and the
          scatter-axis alignment, each with a billboarded label. */}
      <WedgeAnnotations
        frame={built.frame}
        apex={built.apex}
        field={built.field}
        radius={built.rayRadius}
      />
    </group>
  );
}
