import { atom } from "jotai";
import type { Landing } from "../api/landings";

/**
 * UI-facing configuration for the scene. These atoms are the "component data
 * mapped to entities" — the UI writes them, and `globeConfigSystem` reads them
 * each frame and applies the values onto the matching entities/objects.
 *
 * Adding a new tunable is a three-step pattern:
 *   1. add an atom here,
 *   2. read it in a system and apply it to an entity,
 *   3. bind a control to it in the UI.
 */

/** Whether the globe should spin on its own. */
export const autoRotateAtom = atom(true);

/** Auto-rotation speed in radians/second. */
export const rotateSpeedAtom = atom(0.15);

/** Toggle the atmospheric glow shell around the globe. */
export const atmosphereAtom = atom(true);

/** Toggle the meteorite landing points layer. */
export const showPointsAtom = atom(true);

/** Whether the satellite tile engine streams imagery as the camera zooms in. */
export const tilesEnabledAtom = atom(true);

/**
 * A landing the camera is flying toward (set by clicking a point), or `null`
 * when idle. `cameraFlySystem` eases the camera to this lat/lng and clears it on
 * arrival.
 */
export const flyTargetAtom = atom<{ lat: number; lng: number } | null>(null);

/**
 * The meteorite landings fetched from the Python service, in globe-ready form.
 * Filled once by `useLandings`; the points layer reads it to build the cloud.
 */
export const landingsAtom = atom<Landing[]>([]);

/** A landing currently under the cursor, with the screen position to anchor the
 * tooltip. `null` when nothing is hovered. */
export type HoveredLanding = { landing: Landing; x: number; y: number };
export const hoveredLandingAtom = atom<HoveredLanding | null>(null);
