import { Provider } from "jotai";
import { store } from "./state/store";
import { Scene } from "./scene/Scene";
import { ControlsPanel } from "./ui/ControlsPanel";
import { LandingTooltip } from "./ui/LandingTooltip";
import { useLandings } from "./api/useLandings";

/**
 * Inner tree, rendered inside the Provider so its hooks bind to the shared
 * store. `useLandings` kicks off the one-shot fetch that fills `landingsAtom`.
 */
function Paradigm() {
  useLandings();
  return (
    <>
      <Scene />
      <ControlsPanel />
      <LandingTooltip />
    </>
  );
}

/**
 * App composition: one jotai Provider bound to the shared `store` (the same
 * instance the ECS systems read), the full-screen R3F scene, and the HTML UI
 * overlay on top of it.
 */
export default function App() {
  return (
    <Provider store={store}>
      <Paradigm />
    </Provider>
  );
}
