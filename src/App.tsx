import { Provider } from "jotai";
import { store } from "./state/store";
import { Scene } from "./scene/Scene";
import { ControlsPanel } from "./ui/ControlsPanel";
import { LandingTooltip } from "./ui/LandingTooltip";
import { PropertiesPanel } from "./ui/PropertiesPanel";
import { SceneStepper } from "./ui/SceneStepper";
import { useLandings } from "./api/useLandings";
import { useMetbullSites } from "./api/useMetbullSites";

/**
 * Inner tree, rendered inside the Provider so its hooks bind to the shared
 * store. The fetch hooks kick off the one-shot loads that fill `landingsAtom`
 * and `metbullSitesAtom`.
 */
function Paradigm() {
  useLandings();
  useMetbullSites();
  return (
    <>
      <Scene />
      <ControlsPanel />
      <LandingTooltip />
      <PropertiesPanel />
      <SceneStepper />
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
