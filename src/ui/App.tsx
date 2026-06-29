import { Provider } from "jotai";
import { store } from "../state/store";
import { Scene } from "../scene/Scene";
import { SiteTable } from "./SiteTable";
import { LandingTooltip } from "./LandingTooltip";
import { PropertiesPanel, ExitButton } from "./PropertiesPanel";
import { MobileDrawer } from "./MobileDrawer";
import { useIsMobile } from "./useIsMobile";
import { useLandings } from "../api/useLandings";
import { useMetbullSites } from "../api/useMetbullSites";

/**
 * Inner tree, rendered inside the Provider so its hooks bind to the shared
 * store. The fetch hooks kick off the one-shot loads that fill `landingsAtom`
 * and `metbullSitesAtom`.
 *
 * The HTML overlay is laid out two ways over the same full-screen scene: on the
 * desktop the list lives in a left drawer (`SiteTable`) and the active site's
 * numbers in a right panel (`PropertiesPanel`); on phones both fold into a single
 * bottom sheet (`MobileDrawer`).
 */
function DeepScatter() {
  useLandings();
  useMetbullSites();
  const isMobile = useIsMobile();
  return (
    <>
      <Scene />
      <LandingTooltip />
      {isMobile ? (
        <>
          <ExitButton />
          <MobileDrawer />
        </>
      ) : (
        <>
          <SiteTable />
          <PropertiesPanel />
        </>
      )}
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
      <DeepScatter />
    </Provider>
  );
}
