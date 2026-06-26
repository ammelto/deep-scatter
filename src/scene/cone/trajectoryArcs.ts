import * as THREE from "three";
import { flightDir, GLOBE_RADIUS, type Frame } from "../camera/enuFrame";
import { WEDGE_THETA_MAX_DEG, WEDGE_THETA_MIN_DEG } from "./trajectoryWedge";

/**
 * Plausible incoming trajectories for a site's entry wedge, extended beyond the wedge
 * into space as gravity-curved arc lines (globe.gl-style, but built directly —
 * three-globe's own arcs layer only connects two *surface* points). Each arc is the
 * meteor's entry path run in reverse: launched from the apex along a wedge direction and
 * integrated outward under Earth's gravity (centre = the globe-local origin), so it bends
 * exactly the way a body falling toward Earth would. Shared by every wedge `SiteConeWedge`
 * draws — a NASA best-guess cone and a metbull resolved field alike.
 *
 * The bend is only legible at Earth-radius scale, so the speed is a deliberate
 * visualisation choice — a hair above surface escape velocity for a pronounced curve —
 * not the meteor's true tens of km/s, at which the arc would read straight. Orbit *shape*
 * depends only on the speed-to-escape ratio, so GM is arbitrary.
 */
const ARC_GM = 1;
const ARC_SPEED_RATIO = 1.25; // |v₀| / surface escape velocity; lower ⇒ more curved
const ARC_MAX_RADIUS = GLOBE_RADIUS * 2.6; // stop ~1.6 Earth radii above the surface
const ARC_MAX_STEPS = 220;
const ARC_DT = 11;
const ARC_AZ_SAMPLES = 3; // arcs sampled across the azimuth wedge α ± Δ (≥ 2)
const ARC_EL_SAMPLES = 3; // arcs sampled across the elevation prior θ_min … θ_max (≥ 2)
const ARC_FAR_COLOR = new THREE.Color("#16245c"); // …fading into space

const _acc = new THREE.Vector3();
const _sum = new THREE.Vector3();

/** Inverse-square gravitational acceleration toward the globe-local origin. */
function gravityAccel(pos: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const r = pos.length();
  return out.copy(pos).multiplyScalar(-ARC_GM / (r * r * r));
}

/**
 * One gravity-curved trajectory arc from `apex` outward along unit `dir`, integrated with
 * velocity Verlet (stable under an inverse-square field). Coloured with a vertex gradient
 * so it glows at the apex (`nearColor`) and fades into space.
 */
function gravityArc(apex: THREE.Vector3, dir: THREE.Vector3, nearColor: THREE.Color): THREE.Line {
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
  const col = new THREE.Color();
  for (let i = 0; i < points.length; i++) {
    col.copy(nearColor).lerp(ARC_FAR_COLOR, i / (points.length - 1));
    cols.push(col.r, col.g, col.b);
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

/**
 * A fan of gravity arcs sampling the wedge's azimuth × elevation extent (α ± Δ across the
 * entry-elevation prior). Best seen on zoom-out — at Earth scale they fan off the site
 * like incoming meteor trajectories. The caller owns disposal of the returned lines.
 */
export function trajectoryArcs(
  frame: Frame,
  apex: THREE.Vector3,
  azimuthDeg: number,
  azHalfDeg: number,
  nearColor: THREE.ColorRepresentation,
): THREE.Line[] {
  const near = new THREE.Color(nearColor);
  const arcs: THREE.Line[] = [];
  for (let i = 0; i < ARC_AZ_SAMPLES; i++) {
    const azimuth = azimuthDeg - azHalfDeg + (2 * azHalfDeg * i) / (ARC_AZ_SAMPLES - 1);
    for (let j = 0; j < ARC_EL_SAMPLES; j++) {
      const theta =
        WEDGE_THETA_MIN_DEG +
        ((WEDGE_THETA_MAX_DEG - WEDGE_THETA_MIN_DEG) * j) / (ARC_EL_SAMPLES - 1);
      arcs.push(gravityArc(apex, flightDir(frame, azimuth, theta), near));
    }
  }
  return arcs;
}
