import { useEffect, useState } from "react";

/**
 * The viewport width below which the UI switches from the desktop two-panel
 * layout (left list drawer + right properties panel) to the single mobile
 * bottom sheet (`MobileDrawer`). Kept in sync with the `.mdrawer` styles in
 * `styles.css`, which only ever render inside that breakpoint.
 */
const MOBILE_QUERY = "(max-width: 768px)";

/**
 * Tracks whether the viewport is phone-sized, re-rendering on cross-breakpoint
 * resizes (and orientation changes). SSR-safe initial read mirrors the
 * `initialTilesEnabled` window-guard pattern, though this is a client-only SPA.
 */
export function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window === "undefined" ? false : window.matchMedia(MOBILE_QUERY).matches,
  );

  useEffect(() => {
    const mql = window.matchMedia(MOBILE_QUERY);
    const onChange = () => {
      setIsMobile(mql.matches);
    };
    onChange();
    mql.addEventListener("change", onChange);
    return () => {
      mql.removeEventListener("change", onChange);
    };
  }, []);

  return isMobile;
}
