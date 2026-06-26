import { useMemo, useEffect, useState } from "react";
import * as THREE from "three";
import { Billboard, Text, Html } from "@react-three/drei";
import type { ThreeEvent } from "@react-three/fiber";
import { azimuthDir, flightDir, type Frame } from "../camera/enuFrame";
import { WEDGE_THETA_MAX_DEG, WEDGE_THETA_MIN_DEG } from "./trajectoryWedge";

const LABEL_COLOR = "#ffd400"; // the azimuth / half-width / elevation measurements
const AXIS_COLOR = "#36e3ff"; // the recovered-scatter PCA axis (metbull fields only)

// Background colour (matches <Scene>'s clear colour) so label outlines read against
// both the dark sky and the lit globe.
const BG_COLOR = "#05060f";
const ALIGN_OK_COLOR = "#5cff9d"; // α and scatter axis agree
const ALIGN_WARN_COLOR = "#ffb03a"; // they don't — the label is suspect

const ARC_SEGMENTS = 48;

// Lift the whole annotation cluster off the surface (fraction of the ray length) so
// the ground arcs and their labels float clear of the globe instead of z-fighting it.
const LIFT_FRACTION = 0.06;

// Hover emphasis: the hovered segment goes fully opaque, the rest fade back so the one
// the label refers to stands out.
const HIGHLIGHT_OPACITY = 1;
const DIM_FACTOR = 0.4;

// Where each annotation sits along the ray, as a fraction of the wedge ray length, so
// the arcs nest without overlapping regardless of wedge size.
const R_ELEV = 0.45;
const R_AZIMUTH = 0.55;
const R_DELTA = 0.8;
const R_GAP = 0.3;

/** Build a `THREE.Line` arc: `segments + 1` points sampled as `apex + dirAt(t)·r`. */
function arcLine(
  apex: THREE.Vector3,
  dirAt: (t: number) => THREE.Vector3,
  radius: number,
  color: string,
  opacity: number,
): THREE.Line {
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= ARC_SEGMENTS; i++) {
    points.push(apex.clone().addScaledVector(dirAt(i / ARC_SEGMENTS), radius));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(points);
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity, toneMapped: false });
  return new THREE.Line(geo, mat);
}

/** Anchor point for an arc's label: `apex + dirAt(midT)·r`, as a tuple for R3F. */
function anchorAt(
  apex: THREE.Vector3,
  dirAt: (t: number) => THREE.Vector3,
  midT: number,
  radius: number,
): [number, number, number] {
  const point = apex.clone().addScaledVector(dirAt(midT), radius);
  return [point.x, point.y, point.z];
}

/** One drawn segment, keyed so hovering its label can highlight it. */
type ArcSpec = { key: string; line: THREE.Line; base: number };

type LabelSpec = {
  key: string;
  pos: [number, number, number];
  text: string;
  color: string;
  tip: string;
};

/**
 * Measurements painted onto a site's trajectory wedge: the azimuth α and half-width ±Δ as
 * ground arcs, and the entry elevation θ as a vertical arc rising off the ground. For a
 * metbull resolved field (`axisBearingDeg` given) it also draws the recovered scatter's
 * PCA axis and the α↔axis alignment gap — the sanity check that the label azimuth matches
 * the stones; a NASA best-guess cone has no recovered scatter, so those are omitted. Each
 * arc carries a billboarded label that faces the camera as it orbits and the globe spins,
 * so the wedge reads as the numbers it was built from without a side panel; hovering a
 * value pops a tooltip and highlights the segment it measures.
 *
 * Mounted inside `SiteConeWedge`'s group (under the globe `<primitive>`), so everything
 * inherits the globe rotation; `<Billboard>` re-faces each label via its world matrix.
 */
export function WedgeAnnotations({
  frame,
  apex,
  centerDirDeg,
  azHalfDeg,
  thetaDeg,
  axisBearingDeg,
  radius,
}: {
  frame: Frame;
  apex: THREE.Vector3;
  centerDirDeg: number;
  azHalfDeg: number;
  thetaDeg: number;
  axisBearingDeg: number | null;
  radius: number;
}) {
  const [hovered, setHovered] = useState<string | null>(null);

  const { arcs, labels, lift, fontSize, outlineWidth } = useMemo(() => {
    const alpha = centerDirDeg;
    const delta = azHalfDeg;
    const theta = THREE.MathUtils.clamp(thetaDeg, WEDGE_THETA_MIN_DEG, WEDGE_THETA_MAX_DEG);

    // Azimuth swept the short way from North (0°) to α, so the arc never wraps the long
    // way round; `azFor(t)` walks that signed sweep.
    const azSweep = (((alpha % 360) + 540) % 360) - 180; // α folded into (−180, 180]
    const azFor = (t: number) => azimuthDir(frame, azSweep * t);
    const deltaFor = (t: number) => azimuthDir(frame, alpha - delta + 2 * delta * t);
    const elevFor = (t: number) => flightDir(frame, alpha, theta * t);
    const elevSpanFor = (t: number) =>
      flightDir(
        frame,
        alpha,
        WEDGE_THETA_MIN_DEG + (WEDGE_THETA_MAX_DEG - WEDGE_THETA_MIN_DEG) * t,
      );

    const arcs: ArcSpec[] = [
      {
        key: "azimuth",
        line: arcLine(apex, azFor, radius * R_AZIMUTH, LABEL_COLOR, 0.9),
        base: 0.9,
      },
      {
        key: "delta",
        line: arcLine(apex, deltaFor, radius * R_DELTA, LABEL_COLOR, 0.5),
        base: 0.5,
      },
      {
        key: "elev-span",
        line: arcLine(apex, elevSpanFor, radius * R_ELEV, LABEL_COLOR, 0.25),
        base: 0.25,
      },
      {
        key: "elevation",
        line: arcLine(apex, elevFor, radius * R_ELEV, LABEL_COLOR, 0.9),
        base: 0.9,
      },
    ];

    const labels: LabelSpec[] = [
      {
        key: "azimuth",
        pos: anchorAt(apex, azFor, 0.5, radius * R_AZIMUTH),
        text: `α ${Math.round(alpha).toString()}°`,
        color: LABEL_COLOR,
        tip: "Mean entry azimuth α — the compass bearing the meteor arrived from, clockwise from North.",
      },
      {
        key: "delta",
        pos: anchorAt(apex, deltaFor, 0.5, radius * R_DELTA * 1.06),
        text: `±${delta.toFixed(1)}°`,
        color: LABEL_COLOR,
        tip: "Azimuth wedge half-width ±Δ — the angular uncertainty on the entry azimuth.",
      },
      {
        key: "elevation",
        pos: anchorAt(apex, elevFor, 1, radius * R_ELEV * 1.08),
        text: `θ ${Math.round(theta).toString()}°`,
        color: LABEL_COLOR,
        tip: "Entry elevation θ — the flight path's angle above the horizon (swept across the prior range behind it).",
      },
    ];

    // The recovered-scatter axis + α↔axis alignment gap: only a metbull resolved field
    // has stones to fit, so this whole block is skipped for a NASA best-guess cone.
    if (axisBearingDeg !== null) {
      const bearing = axisBearingDeg;
      // α↔axis gap, folded into [0, 90] since a PCA axis is undirected. Small ⇒ the label
      // azimuth is consistent with the recovered scatter.
      const rawGap = (((alpha - bearing) % 180) + 180) % 180;
      const axisGap = Math.min(rawGap, 180 - rawGap);
      const aligned = axisGap <= Math.max(delta, 5);
      const gapColor = aligned ? ALIGN_OK_COLOR : ALIGN_WARN_COLOR;
      // Sweep from the azimuth ray to the scatter axis along the signed shortest turn.
      let gapDelta = ((bearing - alpha + 540) % 360) - 180;
      if (gapDelta > 90) gapDelta -= 180; // axis is undirected — pick the near lobe
      if (gapDelta < -90) gapDelta += 180;
      const gapFor = (t: number) => azimuthDir(frame, alpha + gapDelta * t);

      const bearingDir = azimuthDir(frame, bearing);
      const axisGeo = new THREE.BufferGeometry().setFromPoints([
        apex.clone().addScaledVector(bearingDir, -radius),
        apex.clone().addScaledVector(bearingDir, radius),
      ]);
      const axisLine = new THREE.Line(
        axisGeo,
        new THREE.LineBasicMaterial({
          color: AXIS_COLOR,
          transparent: true,
          opacity: 0.7,
          toneMapped: false,
        }),
      );

      arcs.push(
        { key: "gap", line: arcLine(apex, gapFor, radius * R_GAP, gapColor, 0.95), base: 0.95 },
        { key: "axis", line: axisLine, base: 0.7 },
      );

      const axisTip = apex.clone().addScaledVector(bearingDir, radius);
      labels.push(
        {
          key: "axis",
          pos: [axisTip.x, axisTip.y, axisTip.z],
          text: `axis ${Math.round(bearing).toString()}°`,
          color: AXIS_COLOR,
          tip: "Scatter axis bearing — the principal (PCA) axis of the recovered stone scatter.",
        },
        {
          key: "gap",
          pos: anchorAt(apex, gapFor, 0.5, radius * R_GAP * 1.1),
          // Verdict carried by colour (green = aligned, amber = off); the suffix stays
          // ASCII so it renders in the default 3D font, unlike a ✓/⚠ glyph.
          text: `α-axis ${axisGap.toFixed(1)}°`,
          color: gapColor,
          tip: "Gap between the label azimuth α and the scatter axis. Small (green) ⇒ they agree, so the label is consistent.",
        },
      );
    }

    const liftVec = frame.up.clone().multiplyScalar(radius * LIFT_FRACTION);
    return {
      arcs,
      labels,
      lift: [liftVec.x, liftVec.y, liftVec.z] as [number, number, number],
      fontSize: radius * 0.07,
      outlineWidth: radius * 0.006,
    };
  }, [frame, apex, centerDirDeg, azHalfDeg, thetaDeg, axisBearingDeg, radius]);

  // Highlight the hovered label's segment; fade the rest back so it reads clearly.
  useEffect(() => {
    for (const { key, line, base } of arcs) {
      const mat = line.material as THREE.LineBasicMaterial;
      mat.opacity =
        hovered === null ? base : key === hovered ? HIGHLIGHT_OPACITY : base * DIM_FACTOR;
    }
  }, [hovered, arcs]);

  useEffect(() => {
    return () => {
      for (const { line } of arcs) {
        line.geometry.dispose();
        (line.material as THREE.Material).dispose();
      }
    };
  }, [arcs]);

  return (
    <group position={lift} renderOrder={4}>
      {arcs.map((arc) => (
        <primitive key={arc.key} object={arc.line} />
      ))}
      {labels.map((label) => (
        <Billboard key={label.key} position={label.pos}>
          <Text
            fontSize={fontSize}
            color={label.color}
            anchorX="center"
            anchorY="middle"
            outlineWidth={outlineWidth}
            outlineColor={BG_COLOR}
            material-toneMapped={false}
            onPointerOver={(event: ThreeEvent<PointerEvent>) => {
              event.stopPropagation();
              setHovered(label.key);
            }}
            onPointerOut={() => {
              setHovered(null);
            }}
          >
            {label.text}
          </Text>
          {hovered === label.key && (
            <Html
              position={[0, fontSize * 1.6, 0]}
              center
              zIndexRange={[60, 0]}
              pointerEvents="none"
            >
              <div style={{ ...TOOLTIP_STYLE, borderColor: label.color }}>{label.tip}</div>
            </Html>
          )}
        </Billboard>
      ))}
    </group>
  );
}

const TOOLTIP_STYLE: React.CSSProperties = {
  width: "180px",
  padding: "6px 8px",
  borderRadius: "6px",
  border: "1px solid",
  background: "rgba(5, 6, 15, 0.92)",
  color: "#e8eaf0",
  font: "11px/1.35 system-ui, sans-serif",
  textAlign: "left",
  pointerEvents: "none",
  userSelect: "none",
};
