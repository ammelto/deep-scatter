import { useEffect } from "react";
import { useSetAtom } from "jotai";
import { fetchMetbullSites } from "./metbull";
import { metbullSitesAtom } from "../state/atoms";

/**
 * Fetches the Meteoritical Bulletin seed sites once on mount and pushes them into
 * `metbullSitesAtom`, the source the metbull points layer reads. Mirrors
 * `useLandings`: a one-shot side effect, not per-frame work.
 */
export function useMetbullSites(): void {
  const setSites = useSetAtom(metbullSitesAtom);

  useEffect(() => {
    const controller = new AbortController();
    fetchMetbullSites(controller.signal)
      .then(setSites)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          console.error("failed to load metbull sites", err);
        }
      });
    return () => {
      controller.abort();
    };
  }, [setSites]);
}
