import { useEffect } from "react";
import { useSetAtom } from "jotai";
import { fetchLandings } from "./landings";
import { landingsAtom } from "../state/atoms";

/**
 * Fetches the landings once on mount and pushes them into `landingsAtom`, the
 * single source the points layer reads from. Kept as a hook (not a system)
 * because the fetch is a one-shot side effect, not per-frame work.
 */
export function useLandings(): void {
  const setLandings = useSetAtom(landingsAtom);

  useEffect(() => {
    const controller = new AbortController();
    fetchLandings(controller.signal)
      .then(setLandings)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          console.error("failed to load landings", err);
        }
      });
    return () => {
      controller.abort();
    };
  }, [setLandings]);
}
