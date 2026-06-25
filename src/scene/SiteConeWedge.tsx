import { useEffect, useMemo } from "react";
import * as THREE from "three";
import type ThreeGlobe from "three-globe";
import { useAtomValue, useSetAtom } from "jotai";
import { flySceneAtom, frameSphereAtom, siteGeometryAtom } from "../state/atoms";
import { frameSphereFromPoints, pointsFromGeometry } from "./frameSphere";
import type { SiteGeometry } from "../api/siteGeometry";
import { CONE_HEIGHT, CONE_THETA_MIN_DEG, coneRimRadius } from "./coneModel";
import { azimuthDir, enuToLocal, METERS_TO_UNITS, tangentFrame } from "./enuFrame";
import { trajectoryWedge } from "./trajectoryWedge";
import { trajectoryArcs } from "./trajectoryArcs";
import { WedgeAnnotations } from "./WedgeAnnotations";

/**
 * The per-site directional entry wedge. It draws for the two kinds of resolved bundle,
 * leaving the generic, full-circle prior cone (`UncertaintyCone`) as the only-when-nothing
 * fallback:
 *   - a **NASA best-guess `cone`** (training.md §1): an azimuth wedge centred on the
 *     site's prevailing-wind bearing (the §7 pose proxy, since no fireball measured the
 *     true entry azimuth) with the *wide* half-width the climatological wind steadiness
 *     sets;
 *   - a **metbull resolved `sample_field`**: the *tight* wedge a real observed fall pins
 *     — centred on the label azimuth α with the small half-width Δ the recovered scatter
 *     resolves (the predicted heatmap, not the synthetic scatter, is drawn alongside it).
 * Both read at the same scale and share the same geometry (`trajectoryWedge`); on the
 * ground beneath sits the expected footprint ellipse — where the fragments most likely
 * fell, the search area the wedge implies (the cone's own ellipse, or the field's).
 *
 * Reads the same `siteGeometryAtom` the other renderers do and draws only when the loaded
 * bundle resolves to a wedge (so it and `UncertaintyCone` are mutually exclusive). Mounted
 * inside the globe `<primitive>`, so it inherits the globe's rotation.
 */

/** One site's directional wedge, normalised from either a `cone` or a `sample_field`
 * bundle so the renderer treats the two identically. The footprint is the implied 2σ
 * search ellipse, in the site's ENU frame; absent when the bundle carries none. */
type WedgeSpec = {
  centerDirDeg: number;
  azimuthSpreadDeg: number;
  // Headline entry elevation θ (the mean flight path's angle above the horizon).
  thetaDeg: number;
  // The recovered-scatter PCA axis bearing — only a metbull resolved field has stones to
  // fit, so it's null for a NASA best-guess cone (no axis/alignment annotation drawn).
  axisBearingDeg: number | null;
  footprint: {
    centerEastM: number;
    centerNorthM: number;
    bearingDeg: number;
    semiMajorM: number;
    semiMinorM: number;
  } | null;
};

/** Derive the wedge spec from a bundle: a NASA cone or a metbull resolved field, else
 * null (a bundle with neither — the generic prior cone handles that). */
function wedgeSpecFor(bundle: SiteGeometry): WedgeSpec | null {
  const cone = bundle.cone;
  if (cone) {
    return {
      centerDirDeg: cone.center_dir_deg,
      azimuthSpreadDeg: cone.azimuth_spread_deg,
      thetaDeg: cone.theta0_deg,
      axisBearingDeg: null,
      // The cone's footprint is centred on the apex and aligned with its axis.
      footprint: {
        centerEastM: 0,
        centerNorthM: 0,
        bearingDeg: cone.center_dir_deg,
        semiMajorM: cone.footprint_semi_major_m,
        semiMinorM: cone.footprint_semi_minor_m,
      },
    };
  }
  const field = bundle.sample_field;
  if (field) {
    const ellipse = bundle.ellipse;
    return {
      centerDirDeg: field.alpha_deg,
      azimuthSpreadDeg: field.wedge_halfwidth_deg,
      thetaDeg: field.theta_deg,
      axisBearingDeg: field.bearing_deg,
      footprint: ellipse
        ? {
            centerEastM: ellipse.center_e_m,
            centerNorthM: ellipse.center_n_m,
            bearingDeg: ellipse.bearing_deg,
            semiMajorM: ellipse.semi_major_m,
            semiMinorM: ellipse.semi_minor_m,
          }
        : null,
    };
  }
  return null;
}

const CONE_COLOR = "#ffb300"; // amber, matching the generic prior cone it specialises
const FOOTPRINT_COLOR = "#36e3ff"; // cyan ground ellipse: the implied search area
const LIFT_M = 80; // lift overlays a hair off the surface to avoid z-fighting
const FOOTPRINT_SEGMENTS = 96;

// Base opacities of the cone's three layers (volume, edges, ground footprint).
const VOLUME_OPACITY = 0.12;
const EDGE_OPACITY = 0.55;
const FOOTPRINT_OPACITY = 0.7;
// In Step 2 the camera rises to a birds-eye over the predicted heatmap, which
// becomes the focus; the cone fades almost out of the way so it doesn't fight the
// field for attention while still hinting at the geometry behind the prediction.
const FIELD_DIM = 0.12;

// Apex→far-rim slant length: reaches the widest (θ_min), lowest rim of the prior cone,
// so the directional wedge reads at the same scale as the generic cone it replaces.
const WEDGE_RADIUS = Math.hypot(coneRimRadius(CONE_THETA_MIN_DEG), CONE_HEIGHT);

/** A closed elliptical ring (line loop) for the ground footprint: 2σ semi-axes along
 *  `majorDirDeg` (major) and across it (minor), centred on `center` (the apex for a
 *  cone, or the field ellipse's own offset centre). */
function footprintRing(
  frame: ReturnType<typeof tangentFrame>,
  center: THREE.Vector3,
  majorDirDeg: number,
  semiMajorM: number,
  semiMinorM: number,
): THREE.BufferGeometry {
  const major = azimuthDir(frame, majorDirDeg);
  const minor = azimuthDir(frame, majorDirDeg + 90);
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= FOOTPRINT_SEGMENTS; i++) {
    const phi = (i / FOOTPRINT_SEGMENTS) * Math.PI * 2;
    points.push(
      center
        .clone()
        .addScaledVector(major, 2 * semiMajorM * Math.cos(phi) * METERS_TO_UNITS)
        .addScaledVector(minor, 2 * semiMinorM * Math.sin(phi) * METERS_TO_UNITS),
    );
  }
  return new THREE.BufferGeometry().setFromPoints(points);
}

export function SiteConeWedge({ globe }: { globe: ThreeGlobe }) {
  const bundle = useAtomValue(siteGeometryAtom);
  const scene = useAtomValue(flySceneAtom);
  const setFrameSphere = useSetAtom(frameSphereAtom);
  // Memoised on the bundle so the built geometry (notably the integrated gravity arcs)
  // isn't rebuilt on every unrelated render.
  const spec = useMemo(() => (bundle ? wedgeSpecFor(bundle) : null), [bundle]);

  // Fade the wedge right back once Step 2 frames the heatmap (the focus shifts there).
  const dim = scene?.phase === "field" ? FIELD_DIM : 1;

  const built = useMemo(() => {
    if (!bundle || !spec) return null;
    const frame = tangentFrame(globe, bundle.origin.lat, bundle.origin.lng);
    const apex = enuToLocal(frame, 0, 0, LIFT_M);
    const wedge = trajectoryWedge(
      frame,
      apex,
      spec.centerDirDeg,
      spec.azimuthSpreadDeg,
      WEDGE_RADIUS,
    );
    const footprint = spec.footprint
      ? footprintRing(
          frame,
          enuToLocal(frame, spec.footprint.centerEastM, spec.footprint.centerNorthM, LIFT_M),
          spec.footprint.bearingDeg,
          spec.footprint.semiMajorM,
          spec.footprint.semiMinorM,
        )
      : null;
    // Gravity-curved entry trajectories fanning out into space, sampling the wedge's
    // azimuth × elevation spread — drawn for every site's wedge, NASA or metbull.
    const arcs = trajectoryArcs(frame, apex, spec.centerDirDeg, spec.azimuthSpreadDeg, CONE_COLOR);
    // Framing uses the mean-elevation slant (θ₀), not the θ_min worst case the drawn
    // wedge shares with the generic prior cone — keeps the camera close enough that the
    // cone view fills the frame instead of leaving most pixels as dark sky/terrain.
    const frameSlant = Math.hypot(coneRimRadius(spec.thetaDeg), CONE_HEIGHT);
    const frameWedge = trajectoryWedge(
      frame,
      apex,
      spec.centerDirDeg,
      spec.azimuthSpreadDeg,
      frameSlant,
    );
    const framePoints = [apex, ...frameWedge.outer];
    if (footprint) framePoints.push(...pointsFromGeometry(footprint));
    const frameSphere = frameSphereFromPoints(framePoints);
    frameWedge.volume.dispose();
    frameWedge.edges.dispose();
    return { frame, apex, wedge, footprint, arcs, frameSphere };
  }, [bundle, spec, globe]);

  useEffect(() => {
    if (!built) return;
    return () => {
      built.wedge.volume.dispose();
      built.wedge.edges.dispose();
      built.footprint?.dispose();
      for (const arc of built.arcs) {
        arc.geometry.dispose();
        (arc.material as THREE.Material).dispose();
      }
    };
  }, [built]);

  // Publish the per-site framing sphere (mean-θ wedge + footprint, no space arcs).
  useEffect(() => {
    setFrameSphere(built?.frameSphere ?? null);
    return () => {
      setFrameSphere(null);
    };
  }, [built, setFrameSphere]);

  if (!built || !spec) return null;

  // The arcs + measurement labels belong to the cone-inspection view; once Step 2 rises
  // to frame the heatmap (the cone fades back) they'd clutter the field, so they stand down.
  const showDetail = dim === 1;

  return (
    <group>
      {/* The directional uncertainty cone: translucent volume of plausible flight
          paths (azimuth center ± Δ swept through the elevation prior), outlined. */}
      <mesh geometry={built.wedge.volume} renderOrder={2}>
        <meshBasicMaterial
          color={CONE_COLOR}
          transparent
          opacity={VOLUME_OPACITY * dim}
          side={THREE.DoubleSide}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <lineSegments geometry={built.wedge.edges} renderOrder={3}>
        <lineBasicMaterial
          color={CONE_COLOR}
          transparent
          opacity={EDGE_OPACITY * dim}
          toneMapped={false}
        />
      </lineSegments>

      {/* The implied ground footprint (2σ): where the fragments most likely fell.
          Absent for a resolved field with no committed ellipse. */}
      {built.footprint && (
        <lineLoop geometry={built.footprint} renderOrder={3}>
          <lineBasicMaterial
            color={FOOTPRINT_COLOR}
            transparent
            opacity={FOOTPRINT_OPACITY * dim}
            toneMapped={false}
          />
        </lineLoop>
      )}

      {showDetail && (
        <>
          {/* Plausible incoming trajectories arcing out into space. */}
          {built.arcs.map((arc, index) => (
            <primitive key={index} object={arc} />
          ))}

          {/* The azimuth / half-width / elevation measurements (and, for a metbull field,
              the scatter axis + alignment check), each with a billboarded label. */}
          <WedgeAnnotations
            frame={built.frame}
            apex={built.apex}
            centerDirDeg={spec.centerDirDeg}
            azHalfDeg={spec.azimuthSpreadDeg}
            thetaDeg={spec.thetaDeg}
            axisBearingDeg={spec.axisBearingDeg}
            radius={WEDGE_RADIUS}
          />
        </>
      )}
    </group>
  );
}
