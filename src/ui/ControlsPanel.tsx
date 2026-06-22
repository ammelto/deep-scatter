import { useAtom, useAtomValue } from "jotai";
import {
  atmosphereAtom,
  autoRotateAtom,
  landingsAtom,
  rotateSpeedAtom,
  showPointsAtom,
  tilesEnabledAtom,
} from "../state/atoms";

/**
 * A plain HTML overlay (not inside the Canvas) that edits the jotai atoms.
 * Writes here flow store → globeConfigSystem → entities → three-globe, with no
 * direct reference to the scene. This is the template for every UI control:
 * bind to an atom, let a system apply it.
 */
export function ControlsPanel() {
  const [autoRotate, setAutoRotate] = useAtom(autoRotateAtom);
  const [rotateSpeed, setRotateSpeed] = useAtom(rotateSpeedAtom);
  const [atmosphere, setAtmosphere] = useAtom(atmosphereAtom);
  const [showPoints, setShowPoints] = useAtom(showPointsAtom);
  const [tilesEnabled, setTilesEnabled] = useAtom(tilesEnabledAtom);
  const landings = useAtomValue(landingsAtom);

  return (
    <div className="panel">
      <h1 className="panel__title">Paradigm</h1>
      <p className="panel__subtitle">globe.gl · R3F · ECS · jotai</p>

      <label className="panel__row">
        <input
          type="checkbox"
          checked={autoRotate}
          onChange={(event) => {
            setAutoRotate(event.target.checked);
          }}
        />
        <span>Auto-rotate</span>
      </label>

      <label className="panel__row panel__row--column">
        <span>Rotation speed: {rotateSpeed.toFixed(2)}</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={rotateSpeed}
          disabled={!autoRotate}
          onChange={(event) => {
            setRotateSpeed(Number(event.target.value));
          }}
        />
      </label>

      <label className="panel__row">
        <input
          type="checkbox"
          checked={atmosphere}
          onChange={(event) => {
            setAtmosphere(event.target.checked);
          }}
        />
        <span>Atmosphere</span>
      </label>

      <label className="panel__row">
        <input
          type="checkbox"
          checked={showPoints}
          onChange={(event) => {
            setShowPoints(event.target.checked);
          }}
        />
        <span>
          Landings
          {landings.length > 0 && (
            <span className="panel__count"> · {landings.length.toLocaleString()}</span>
          )}
        </span>
      </label>

      <label className="panel__row">
        <input
          type="checkbox"
          checked={tilesEnabled}
          onChange={(event) => {
            setTilesEnabled(event.target.checked);
          }}
        />
        <span>Map tiles</span>
      </label>

      <p className="panel__hint">Click a landing to fly in · scroll to zoom</p>
      {tilesEnabled && (
        <p className="panel__attribution">
          Imagery © Esri · Terrain © Stadia Maps, Stamen Design, OpenMapTiles, OSM
        </p>
      )}
    </div>
  );
}
