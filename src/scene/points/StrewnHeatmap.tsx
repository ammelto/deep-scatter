import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type ThreeGlobe from "three-globe";
import { useFrame } from "@react-three/fiber";
import { useAtomValue, useSetAtom } from "jotai";
import {
  cameraSettledAtom,
  sceneTilesLoadingAtom,
  siteGeometryAtom,
  strewnHeatmapAtom,
} from "../../state/atoms";
import { fetchSiteHeatmap, type Heatmap } from "../../api/siteGeometry";
import { enuToLocal, METERS_TO_UNITS, tangentFrame } from "../camera/enuFrame";
import { fieldQuadExtentM } from "../camera/fieldFraming";

/**
 * The predictor's strewn-field overlay for the selected site, painted flat on the globe
 * tiles by a single shader that handles both states and the transition between them:
 *
 *   - while inference runs (`loading`), it animates a procedural "heat blob" field over
 *     the patch of ground the result will land on — the loading indicator, drawn in the
 *     exact spot the heatmap will appear rather than as a detached spinner;
 *   - once the data arrives (`ready`), it *settles* (`uMix` eases 0→1) from that animation
 *     into the real predicted field, then holds it as the final heatmap.
 *
 * One ramp colours both, so the morph is seamless.
 *
 * Owns the on-demand fetch of the heatmap from its dedicated, longer-running endpoint
 * (`fetchSiteHeatmap`): when the loaded bundle is a recoverable cone site, it requests the
 * prediction, publishing `loading`/`ready`/`unavailable` to `strewnHeatmapAtom` (so
 * `PropertiesPanel` can show its text indicator) — inference can be slow, so it must not
 * block the scene. The engine returns the trained net's probability field, posed into the
 * site's real azimuth, as sparse `[e_m, n_m, prob]` cells in the ENU frame; we bake those
 * into a grayscale intensity texture the shader samples.
 *
 * Mounted inside the globe `<primitive>`, so it inherits the globe's rotation like the
 * other overlays.
 */

const LIFT_M = 12; // sit just above the tiles to avoid z-fighting, low enough to read as ground
const TEX_RES = 256; // field raster resolution (px per side)
const BLOB_CELL_SCALE = 1.5; // blob radius as a multiple of cell size, so neighbours merge
const MIX_RATE = 1.8; // how fast uMix eases toward its target (≈ a 1–2 s settle)

const LOADING_OPACITY = 0.45;
const FIELD_OPACITY = 0.5;

// The inference grid is fixed for every site (model/inference/training/config.py:
// grid=48, extent_m=60_000) → a 120 km × 120 km field centred on the impact point. The
// overlay quad spans this full possible extent so the loading animation covers the whole
// area the heatmap can land on, not just the cone footprint.
/** Side length (metres) of the overlay quad: the field grid grown to fit the loading circle. */
function quadExtentM(heatmap: Heatmap | null): number {
  return fieldQuadExtentM(heatmap);
}

/**
 * Bake the sparse field cells into a grayscale intensity texture spanning the overlay
 * quad's extent (`[-halfM, +halfM]` in E and N), so it aligns cell-for-cell with the quad's
 * UVs and sits centred inside the larger enclosing quad. Intensity is accumulated additively
 * (overlapping soft blobs build up density) then normalised to its own peak; the shader does
 * the colouring/alpha.
 */
function bakeField(
  cells: [number, number, number][],
  cellM: number,
  halfM: number,
): THREE.CanvasTexture | null {
  let pMax = 0;
  for (const [, , p] of cells) pMax = Math.max(pMax, p);
  if (pMax <= 0) return null;
  const extentM = 2 * halfM;

  // Pass 1: accumulate intensity as additive white blobs over the quad extent.
  const acc = document.createElement("canvas");
  acc.width = acc.height = TEX_RES;
  const ax = acc.getContext("2d");
  if (!ax) return null;
  ax.fillStyle = "black";
  ax.fillRect(0, 0, TEX_RES, TEX_RES);
  ax.globalCompositeOperation = "lighter";
  const blobR = Math.max(2, ((cellM * BLOB_CELL_SCALE) / extentM) * TEX_RES);
  for (const [e, n, p] of cells) {
    const cx = ((e + halfM) / extentM) * TEX_RES;
    const cy = ((halfM - n) / extentM) * TEX_RES; // north → up (canvas y grows downward)
    const a = p / pMax;
    const g = ax.createRadialGradient(cx, cy, 0, cx, cy, blobR);
    g.addColorStop(0, `rgba(255,255,255,${String(a)})`);
    g.addColorStop(1, "rgba(255,255,255,0)");
    ax.fillStyle = g;
    ax.beginPath();
    ax.arc(cx, cy, blobR, 0, Math.PI * 2);
    ax.fill();
  }

  // Pass 2: normalise to the densest texel and write the intensity into RGB (grayscale).
  const src = ax.getImageData(0, 0, TEX_RES, TEX_RES);
  let iMax = 0;
  for (let i = 0; i < src.data.length; i += 4) iMax = Math.max(iMax, src.data[i]);
  iMax = iMax || 1;
  const out = document.createElement("canvas");
  out.width = out.height = TEX_RES;
  const ox = out.getContext("2d");
  if (!ox) return null;
  const dst = ox.createImageData(TEX_RES, TEX_RES);
  for (let i = 0; i < src.data.length; i += 4) {
    const v = Math.round((src.data[i] / iMax) * 255);
    dst.data[i] = v;
    dst.data[i + 1] = v;
    dst.data[i + 2] = v;
    dst.data[i + 3] = 255;
  }
  ox.putImageData(dst, 0, 0);

  const texture = new THREE.CanvasTexture(out);
  texture.colorSpace = THREE.NoColorSpace; // intensity field, not colour — no sRGB decode
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// One shader for both states. The procedural "heat blob" loading field (~112 drifting
// points accumulated in UV space) and the baked data field are each reduced to a scalar
// weight, blended by `uMix`, then coloured through one blue→cyan→green→yellow→red ramp.
// Alpha fades to transparent where the field is weak so the map tiles read through.
const FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uFieldOpacity;
  uniform float uMix;
  uniform float uHasField;
  uniform sampler2D uField;

  // Ramp stops (rare → hot): deep blue, cyan, green, yellow, red.
  vec3 RAMP_COL(int i) {
    if (i == 0) return vec3(0.0, 0.0, 0.6);
    if (i == 1) return vec3(0.0, 1.0, 1.0);
    if (i == 2) return vec3(0.0, 1.0, 0.0);
    if (i == 3) return vec3(1.0, 1.0, 0.0);
    return vec3(1.0, 0.0, 0.0);
  }
  float RAMP_POS(int i) {
    if (i == 0) return 0.0;
    if (i == 1) return 0.15;
    if (i == 2) return 0.5;
    if (i == 3) return 0.65;
    return 1.0;
  }

  vec3 heat4(float weight) {
    if (weight <= RAMP_POS(0)) return RAMP_COL(0);
    if (weight >= RAMP_POS(4)) return RAMP_COL(4);
    for (int i = 1; i < 5; i++) {
      if (weight < RAMP_POS(i)) {
        float a = (weight - RAMP_POS(i - 1)) / (RAMP_POS(i) - RAMP_POS(i - 1));
        return mix(RAMP_COL(i - 1), RAMP_COL(i), a);
      }
    }
    return RAMP_COL(4);
  }

  // Soft falloff of one drifting point's contribution at uv.
  float d(vec2 a, vec2 b) {
    return pow(max(0.0, 1.0 - distance(a, b) / 0.6), 2.0);
  }

  void main() {
    // Procedural loading weight (animated), in the Shadertoy-style ±2 UV space.
    vec2 puv = vUv * 4.0 - vec2(2.0);
    float proc = 0.0;
    for (float i = 0.0; i < 112.0; i++) {
      proc += 0.5 * d(puv, vec2(
        sin(uTime * 0.3 + i) * 2.0 + 2.0 * sin(i * i),
        cos(uTime * 0.4 + i * 1.5) * 2.0
      ));
    }

    float dataW = uHasField > 0.5 ? texture2D(uField, vUv).r : 0.0;
    float weight = mix(proc, dataW, uMix);
    vec3 col = heat4(weight);

    // Mask the loading field to a soft-edged circular disc (the inscribed circle of the
    // quad, which encloses the grid) so it reads as a circle, not a stark rectangle.
    float r = distance(vUv, vec2(0.5));
    float disc = 1.0 - smoothstep(0.44, 0.5, r);

    // Loading: glowing blobs over the tiles (background mostly transparent). Settled:
    // probability-driven alpha so low-likelihood ground stays readable. Blend by uMix.
    float loadingAlpha = uOpacity * smoothstep(0.05, 0.6, proc) * disc;
    // Peak opacity is well under 1 so the streets/POIs on the tiles read through the field;
    // the gamma keeps low-probability ground especially faint.
    float dataAlpha = uFieldOpacity * pow(clamp(dataW, 0.0, 1.0), 0.6);
    float alpha = mix(loadingAlpha, dataAlpha, uMix);

    gl_FragColor = vec4(col, alpha);
  }
`;

export function StrewnHeatmap({ globe }: { globe: ThreeGlobe }) {
  const bundle = useAtomValue(siteGeometryAtom);
  const cameraSettled = useAtomValue(cameraSettledAtom);
  const setState = useSetAtom(strewnHeatmapAtom);
  const { status, heatmap } = useAtomValue(strewnHeatmapAtom);
  const sceneTilesLoading = useAtomValue(sceneTilesLoadingAtom);
  const heatMaterialRef = useRef<THREE.ShaderMaterial>(null);

  // Every selected site gets the predicted heatmap now — NASA cones, synthesized 'Found'
  // cones, and metbull observed falls alike (their old scatter was synthetic). We have a
  // bundle (so an origin to place on) and the site isn't explicitly below the recovery
  // threshold; the endpoint 404s for anything genuinely unpredictable.
  const eligible = !!bundle && bundle.recoverable !== false;
  const name = bundle?.name;

  // Fetch the heatmap on its own (slow) endpoint when a recoverable site loads, publishing
  // status so the panel can show a "predicting…" indicator. Aborts on site change/unmount.
  useEffect(() => {
    if (!eligible || !name) {
      setState({ status: "idle", heatmap: null });
      return;
    }
    const controller = new AbortController();
    setState({ status: "loading", heatmap: null });
    fetchSiteHeatmap(name, controller.signal)
      .then((h) => {
        if (controller.signal.aborted) return;
        setState(h ? { status: "ready", heatmap: h } : { status: "idle", heatmap: null });
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          console.error("site heatmap fetch failed", err);
          setState({ status: "unavailable", heatmap: null });
        }
      });
    return () => {
      controller.abort();
    };
  }, [eligible, name, setState]);

  const heatUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uOpacity: { value: LOADING_OPACITY },
      uFieldOpacity: { value: FIELD_OPACITY },
      uMix: { value: 0 },
      uHasField: { value: 0 },
      uField: { value: null as THREE.Texture | null },
    }),
    [],
  );

  // Bake the predicted field into an intensity texture once it arrives; dispose on change.
  const fieldTexture = useMemo(() => {
    if (!heatmap || heatmap.cells.length === 0) return null;
    return bakeField(heatmap.cells, heatmap.cell_m, quadExtentM(heatmap) / 2);
  }, [heatmap]);
  useEffect(() => {
    if (!fieldTexture) return;
    return () => {
      fieldTexture.dispose();
    };
  }, [fieldTexture]);

  // Lay the quad flat on the site's ENU tangent plane (local +X→east, +Y→north, normal→up),
  // centred on the impact point and sized to the full field extent.
  const placement = useMemo(() => {
    if (!bundle) return null;
    const frame = tangentFrame(globe, bundle.origin.lat, bundle.origin.lng);
    const position = enuToLocal(frame, 0, 0, LIFT_M);
    const basis = new THREE.Matrix4().makeBasis(frame.east, frame.north, frame.up);
    const quaternion = new THREE.Quaternion().setFromRotationMatrix(basis);
    return {
      position: position.toArray(),
      quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w] as [
        number,
        number,
        number,
        number,
      ],
      side: quadExtentM(heatmap) * METERS_TO_UNITS,
    };
  }, [bundle, globe, heatmap]);

  // The overlay is part of the cone scene, not a field-view-only thing: it appears the moment a
  // recoverable site loads and animates its procedural loading look over the impact point in
  // both views (the "Strewn field" button just reorients the camera). It keeps animating until
  // the load has finished *and* the fly-in camera has settled — whichever happens last — then
  // eases into the static predicted field (`uMix` 0→1) and holds it.
  const visible = !!placement && (status === "loading" || status === "ready");
  const loadComplete = status === "ready" && !sceneTilesLoading && !!fieldTexture;

  // Latch the settle once both gates clear, so a later view toggle (which re-tweens the camera,
  // dropping `cameraSettled` back to false) doesn't restart the loading animation. The fetch
  // effect resets status to "loading" on each new site, which re-arms the latch below.
  const settledIntoField = useRef(false);
  if (status === "loading") settledIntoField.current = false;

  // Drive the morph each frame, writing straight into the material's own uniforms (the reliable
  // path — don't assume the prop object and the material's uniforms stay the same reference).
  // The blobs drift for the whole morph (while uMix < 1) so they stay alive through the
  // cross-fade, not just while inference is pending.
  useFrame((state, dt) => {
    const heatMaterial = heatMaterialRef.current;
    if (!heatMaterial) return;
    if (loadComplete && cameraSettled) settledIntoField.current = true;
    const targetMix = settledIntoField.current ? 1 : 0;
    const heatU = heatMaterial.uniforms;
    heatU.uField.value = fieldTexture;
    heatU.uHasField.value = fieldTexture ? 1 : 0;
    heatU.uOpacity.value = LOADING_OPACITY;
    heatU.uFieldOpacity.value = FIELD_OPACITY;
    const mix = Number(heatU.uMix.value);
    if (mix < 1) heatU.uTime.value = state.clock.elapsedTime;
    heatU.uMix.value = mix + (targetMix - mix) * Math.min(1, dt * MIX_RATE);
  });

  if (!visible) return null;

  return (
    <group position={placement.position} quaternion={placement.quaternion}>
      <mesh>
        <planeGeometry args={[placement.side, placement.side]} />
        <shaderMaterial
          ref={heatMaterialRef}
          vertexShader={VERTEX_SHADER}
          fragmentShader={FRAGMENT_SHADER}
          uniforms={heatUniforms}
          transparent
          depthWrite={false}
          side={THREE.DoubleSide}
          toneMapped={false}
          polygonOffset
          polygonOffsetFactor={-4}
          polygonOffsetUnits={-4}
        />
      </mesh>
    </group>
  );
}
