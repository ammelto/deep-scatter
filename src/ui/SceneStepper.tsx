import { useAtom } from "jotai";
import { flySceneAtom, type FlyPhase } from "../state/atoms";

/** The ordered, user-visible steps of the camera scene (exit isn't a step). */
const STEPS: { phase: FlyPhase; label: string }[] = [
  { phase: "zoom", label: "Zoom to site" },
  { phase: "tilt", label: "Tilt to azimuth" },
];

/**
 * The controls for the scripted camera scene (see `flySceneAtom`), shown only
 * while a scene is active. Next advances Step 1 → Step 2 (zoom → tilt); the X
 * restores the angle and zooms back out (→ exit). cameraFlySystem plays each
 * transition and clears the scene when exit completes, which unmounts this. Plain
 * HTML overlay, like ControlsPanel.
 */
export function SceneStepper() {
  const [scene, setScene] = useAtom(flySceneAtom);
  if (!scene) return null;

  const { phase } = scene;
  const exiting = phase === "exit";
  // Which step is current. During exit we still show Step 2 as the furthest point.
  const activeIndex = phase === "zoom" ? 0 : 1;

  return (
    <div className="stepper">
      <button
        type="button"
        className="stepper__close"
        aria-label="Exit scene"
        disabled={exiting}
        onClick={() => {
          setScene({ ...scene, phase: "exit" });
        }}
      >
        ×
      </button>

      <ol className="stepper__steps">
        {STEPS.map((step, index) => {
          const done = index < activeIndex || exiting;
          const active = index === activeIndex && !exiting;
          return (
            <li
              key={step.phase}
              className={
                "stepper__step" +
                (active ? " stepper__step--active" : "") +
                (done ? " stepper__step--done" : "")
              }
            >
              <span className="stepper__index">{index + 1}</span>
              {step.label}
            </li>
          );
        })}
      </ol>

      <button
        type="button"
        className="stepper__next"
        disabled={phase !== "zoom"}
        onClick={() => {
          setScene({ ...scene, phase: "tilt" });
        }}
      >
        {phase === "zoom" ? "Next →" : exiting ? "Exiting…" : "Done"}
      </button>
    </div>
  );
}
