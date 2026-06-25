import { useEffect, useRef } from "react";
import * as THREE from "three";
import type ThreeGlobe from "three-globe";
import { useFrame } from "@react-three/fiber";
import { useAtomValue, useSetAtom } from "jotai";
import {
  flySceneAtom,
  sceneTilesLoadingAtom,
  tilesEnabledAtom,
  type FlyPhase,
} from "../state/atoms";
import { basemapTileUrl, type BasemapStyle } from "./tileSources";
import { liftAlt, patchTiles, tileGeometry } from "./tilePatch";

/**
 * The fly-in basemap, rendered as our own bounded *patches* of tiles instead of streamed through
 * three-globe's tile engine. Two patches centred on the impact point, one per scene state:
 *   - a **dark, medium-fidelity** patch framing the entry cone (cone view), and
 *   - a **light, high-fidelity** patch under the strewn-field heatmap (field view).
 *
 * Why patches and not the engine: the engine picks one global level from camera altitude and
 * re-fetches a fresh tile set at *every* level the camera passes through on the way down — a
 * request storm against the Stadia endpoint, most of it superseded. Instead we fetch a fixed,
 * bounded block of tiles for exactly the two states we care about and lay them on the globe
 * ourselves. The engine is capped to a coarse level during scenes (`globeConfigSystem`) and just
 * paints a styled backdrop behind these patches.
 *
 * Both patches are built the moment a site is picked (cone phase), so the light/field patch is
 * already loaded and **fades in** instantly when the user toggles to the strewn-field view — and
 * the dark/cone patch fades in on arrival. Fades are per-patch cross-fades over the coarse engine
 * backdrop, never hard pops. The strewn-field loading animation holds until *both* patches are in
 * (`sceneTilesLoadingAtom`), so the heatmap never settles over a still-loading map.
 *
 * Mounted inside the globe `<primitive>`, so the patches inherit the globe's rotation; tile
 * corners come from the globe's own `getCoords`, so they sit flush on the sphere and seam exactly.
 */

const FADE_RATE = 3; // opacity units/sec — a ~0.3–0.4 s cross-fade as the view toggles

/** A scene state's tile patch: which Stadia style, how deep, how wide, how high off the surface,
 * and the phase it fades in for. */
type PatchDescriptor = {
  style: BasemapStyle;
  level: number;
  radius: number; // (2r+1)² tiles
  liftM: number;
  fadeWhenPhase: Extract<FlyPhase, "cone" | "field">;
};

// Dark cone patch: level 11 ≈ 19.6 km tiles, 7×7 ≈ 137 km of medium-fidelity dark basemap framing
// the cone (covers the ~70 km cone bounding radius with slack). Light field patch: level 16 ≈
// 611 m tiles, 11×11 ≈ 6–7 km of high-fidelity light basemap over the heatmap core. Dark sits a
// touch lower than light so the light patch is unambiguously on top during the cone→field overlap.
const PATCHES: PatchDescriptor[] = [
  { style: "dark", level: 11, radius: 3, liftM: 4, fadeWhenPhase: "cone" },
  { style: "light", level: 16, radius: 5, liftM: 6, fadeWhenPhase: "field" },
];

/** Per-patch mutable state the build effect fills and the per-frame fade reads. */
type PatchRuntime = { materials: THREE.MeshBasicMaterial[]; loaded: boolean; opacity: number };

export function SceneBasemapPatches({ globe }: { globe: ThreeGlobe }) {
  const scene = useAtomValue(flySceneAtom);
  const tilesEnabled = useAtomValue(tilesEnabledAtom);
  const setLoading = useSetAtom(sceneTilesLoadingAtom);

  const groupRefs = useRef<(THREE.Group | null)[]>([]);
  const runtimeRef = useRef<PatchRuntime[]>(
    PATCHES.map(() => ({ materials: [], loaded: false, opacity: 0 })),
  );
  // The active phase, read by the per-frame fade without re-subscribing.
  const phaseRef = useRef<FlyPhase | undefined>(undefined);
  phaseRef.current = scene?.phase;

  const lat = scene?.target.lat;
  const lng = scene?.target.lng;
  const siteId = scene?.siteName ?? null;

  // Build + load both patches when the site changes (during the cone view), so the field patch is
  // preloaded and ready to fade in by the time the user toggles to the strewn-field view.
  useEffect(() => {
    const groups = groupRefs.current;
    const runtime = runtimeRef.current;
    runtime.forEach((rt, i) => {
      rt.loaded = false;
      rt.opacity = 0;
      rt.materials = [];
      const group = groups[i];
      if (group) group.visible = false;
    });

    if (!tilesEnabled || lat === undefined || lng === undefined) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const loader = new THREE.TextureLoader();
    let cancelled = false;
    const tileLists = PATCHES.map((d) => patchTiles(lat, lng, d.level, d.radius));
    const pending = tileLists.map((tiles) => tiles.length);
    const meshesByPatch: THREE.Mesh[][] = PATCHES.map(() => []);

    const allSettled = () => pending.every((p) => p <= 0);
    const settle = (i: number) => {
      if (cancelled) return; // a superseded site's late tiles must not touch the new one's state
      pending[i]--;
      if (pending[i] <= 0) runtime[i].loaded = true;
      if (allSettled()) setLoading(false);
    };

    // Enqueue the dark (cone) patch before the light (field) patch, so the connection pool favours
    // the patch shown first.
    PATCHES.forEach((descriptor, i) => {
      const group = groups[i];
      if (!group) return;
      const alt = liftAlt(descriptor.liftM);
      for (const tile of tileLists[i]) {
        loader.load(
          basemapTileUrl(descriptor.style, tile.x, tile.y, descriptor.level, siteId),
          (texture) => {
            if (cancelled) {
              texture.dispose();
              return;
            }
            texture.colorSpace = THREE.SRGBColorSpace;
            texture.anisotropy = 4; // crisp at the oblique cone-view angle
            const material = new THREE.MeshBasicMaterial({
              map: texture,
              transparent: true,
              opacity: runtime[i].opacity,
              depthWrite: false, // translucent during the fade; sits above the engine tiles by lift
            });
            const mesh = new THREE.Mesh(tileGeometry(globe, tile, descriptor.level, alt), material);
            group.add(mesh);
            meshesByPatch[i].push(mesh);
            runtime[i].materials.push(material);
            settle(i);
          },
          undefined,
          // On error just settle (a missing tile leaves the coarse engine backdrop showing through).
          () => {
            settle(i);
          },
        );
      }
    });
    if (allSettled()) setLoading(false);

    return () => {
      cancelled = true;
      meshesByPatch.forEach((meshes, i) => {
        const group = groups[i];
        for (const mesh of meshes) {
          group?.remove(mesh);
          mesh.geometry.dispose();
          const material = mesh.material as THREE.MeshBasicMaterial;
          material.map?.dispose();
          material.dispose();
        }
        runtime[i].materials = [];
      });
      setLoading(false);
    };
  }, [globe, lat, lng, tilesEnabled, siteId, setLoading]);

  // Cross-fade: ease each patch's opacity toward 1 only in its phase (and once loaded), else 0.
  // Writing straight into the shared materials each frame keeps each patch in lockstep.
  useFrame((_state, dt) => {
    const groups = groupRefs.current;
    const runtime = runtimeRef.current;
    const phase = phaseRef.current;
    PATCHES.forEach((descriptor, i) => {
      const group = groups[i];
      if (!group) return;
      const rt = runtime[i];
      const target = phase === descriptor.fadeWhenPhase && rt.loaded ? 1 : 0;
      rt.opacity = THREE.MathUtils.damp(rt.opacity, target, FADE_RATE, dt);
      group.visible = rt.opacity > 0.001;
      for (const material of rt.materials) material.opacity = rt.opacity;
    });
  });

  return (
    <>
      {PATCHES.map((descriptor, i) => (
        <group
          key={descriptor.fadeWhenPhase}
          ref={(group) => {
            groupRefs.current[i] = group;
          }}
          renderOrder={0}
        />
      ))}
    </>
  );
}
