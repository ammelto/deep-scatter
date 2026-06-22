import { useAtomValue } from "jotai";
import { hoveredLandingAtom } from "../state/atoms";

/**
 * A cursor-following label that names the meteorite under the pointer. Reads
 * `hoveredLandingAtom` (written by the points layer) and renders nothing when
 * nothing is hovered. Plain HTML overlay, like ControlsPanel.
 */
export function LandingTooltip() {
  const hovered = useAtomValue(hoveredLandingAtom);
  if (!hovered) return null;

  const { landing, x: left, y: top } = hovered;
  return (
    <div className="tooltip" style={{ left, top }}>
      <span className="tooltip__name">{landing.name}</span>
      {landing.year != null && <span className="tooltip__meta">{landing.year}</span>}
    </div>
  );
}
