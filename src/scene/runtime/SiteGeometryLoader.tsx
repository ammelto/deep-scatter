import { useEffect } from "react";
import { useSetAtom, useAtomValue } from "jotai";
import { fetchSiteGeometry } from "../../api/siteGeometry";
import { flySceneAtom, siteGeometryAtom } from "../../state/atoms";

/**
 * Owns the on-demand fetch of the active scene's site geometry (`/api/site-geometry`),
 * keyed by the flown-in site's name, and publishes it to `siteGeometryAtom`. Renders
 * nothing — it's pure data plumbing the scene renderers (`SiteConeWedge`, `StrewnHeatmap`,
 * `PropertiesPanel`, `UncertaintyCone`) read from.
 *
 * This used to live inside the sample-field renderer; it was lifted out so the synthetic
 * scatter could be retired (every site now shows the predicted heatmap instead) without
 * losing the geometry every other overlay depends on.
 */
export function SiteGeometryLoader() {
  const scene = useAtomValue(flySceneAtom);
  const setGeometry = useSetAtom(siteGeometryAtom);
  const siteName = scene?.siteName;

  useEffect(() => {
    if (!siteName) {
      setGeometry(null);
      return;
    }
    setGeometry(null);
    const controller = new AbortController();
    fetchSiteGeometry(siteName, controller.signal)
      .then((g) => {
        if (controller.signal.aborted) return;
        setGeometry(g);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          console.error("site geometry fetch failed", err);
          setGeometry(null);
        }
      });
    return () => {
      controller.abort();
    };
  }, [siteName, setGeometry]);

  return null;
}
