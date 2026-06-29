import { useEffect, useLayoutEffect, useRef, useState, type TouchEvent } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { drawerCoversScreenAtom, flySceneAtom } from "../state/atoms";
import { SiteTable } from "./SiteTable";
import { PropertiesPanel, ViewToggle } from "./PropertiesPanel";

/**
 * The bottom sheet's snap points (detents). Which set is reachable depends on whether a
 * site is focused — see `detentOrder`:
 *
 *   - peek:      nothing focused, just a prompt to open the list.
 *   - minimized: a site is focused; a compact bar with its name + the camera-view toggle.
 *   - full:      a site is focused; the full `PropertiesPanel` impact data.
 *   - list:      the searchable site list takes over the screen.
 */
type Detent = "peek" | "minimized" | "full" | "list";

/** A drag shorter than this (px) is treated as a tap, not a swipe, so `onClick` still fires. */
const TAP_SLOP_PX = 8;

/** Fixed pixel heights for the compact detents; `list` fills the viewport, `full` fits content. */
const PEEK_PX = 92;
const MINIMIZED_PX = 116;

/** Fallback `full` height before the panel content has been measured. */
const FULL_FALLBACK_FRACTION = 0.46;

/**
 * The detent's height in CSS pixels. `full` is sized to the measured content height
 * (`fullPx`) so the sheet grows to contain the details rather than scrolling them.
 */
function detentHeight(detent: Detent, vh: number, fullPx: number): number {
  switch (detent) {
    case "peek":
      return PEEK_PX;
    case "minimized":
      return MINIMIZED_PX;
    case "full":
      return Math.min(fullPx, vh);
    case "list":
      return vh;
  }
}

/** Snap points reachable from the current focus, smallest → largest. */
function detentOrder(focused: boolean): Detent[] {
  return focused ? ["minimized", "full", "list"] : ["peek", "list"];
}

/** The reachable detent whose height is closest to `height` px — where a release snaps to. */
function nearestDetent(height: number, order: Detent[], vh: number, fullPx: number): Detent {
  return order.reduce((best, detent) =>
    Math.abs(detentHeight(detent, vh, fullPx) - height) <
    Math.abs(detentHeight(best, vh, fullPx) - height)
      ? detent
      : best,
  );
}

/**
 * The phone-sized layout: one bottom sheet that replaces the desktop's left list
 * drawer (`SiteTable`) and right properties panel (`PropertiesPanel`), reusing both
 * components unchanged inside it.
 *
 * The sheet tracks the finger 1:1 while dragging (height follows the touch, transition
 * off) and snaps to the nearest reachable detent on release, for a native bottom-sheet
 * feel. The grip can also be tapped to toggle the list open/closed.
 *
 * When a site is focused there are three detents: it opens at `minimized` (just the name
 * and the camera-view toggle), swipes up to `full` (the impact data), and swipes all the
 * way up to `list` — the searchable list, scrolled to the focused site's row. With nothing
 * focused the sheet sits at `peek` and swipes up to `list`. Focusing a site (a list pick or
 * a globe marker tap) resets the sheet to its `minimized` default via `flySceneAtom`.
 */
export function MobileDrawer() {
  const scene = useAtomValue(flySceneAtom);
  const setDrawerCoversScreen = useSetAtom(drawerCoversScreenAtom);
  const focused = scene !== null;
  // Identity of the focused site, stable across camera-phase toggles (cone ⇄ field) but
  // changing when a different site is picked — the trigger for the minimized reset below.
  const siteKey = scene
    ? (scene.next?.siteName ??
      scene.siteName ??
      `${scene.target.lat.toString()},${scene.target.lng.toString()}`)
    : null;

  const [detent, setDetent] = useState<Detent>("peek");
  const [vh, setVh] = useState(() => (typeof window === "undefined" ? 800 : window.innerHeight));
  // Live drag height in px; non-null only mid-drag, when it overrides the detent height.
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  // Measured natural height of the `full` detent's content, so the sheet grows to contain
  // the panel instead of scrolling it. Starts as a viewport fraction until measured.
  const [fullPx, setFullPx] = useState(() =>
    Math.round((typeof window === "undefined" ? 800 : window.innerHeight) * FULL_FALLBACK_FRACTION),
  );
  const dragStart = useRef<{ y: number; h: number } | null>(null);
  const dragHeightRef = useRef<number>(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const gripRef = useRef<HTMLButtonElement | null>(null);
  const fullRef = useRef<HTMLDivElement | null>(null);

  // Open at the minimized default whenever a (new) site is focused; fall back to the peek
  // prompt when the scene clears. Only fires on a focus/site change, so manual swipes stick.
  useEffect(() => {
    setDetent(siteKey ? "minimized" : "peek");
  }, [siteKey]);

  useEffect(() => {
    const onResize = () => {
      setVh(window.innerHeight);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
    };
  }, []);

  // While `full` is shown, track the panel's natural height (grip + content) so the sheet
  // sizes to fit. A ResizeObserver re-measures as the bundle and heatmap status load in.
  useLayoutEffect(() => {
    const content = fullRef.current;
    if (detent !== "full" || content === null) return;
    const measure = () => {
      const gripPx = gripRef.current?.offsetHeight ?? 0;
      // +1 for the top border (border-box height) so the content never overflows into a scroll.
      setFullPx(content.offsetHeight + gripPx + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => {
      observer.disconnect();
    };
  }, [detent, siteKey]);

  // Tell the fixed ExitButton to hide while the sheet covers the screen (the `list` detent),
  // so it doesn't overlap the list. Reset when the drawer unmounts (e.g. resize to desktop).
  useEffect(() => {
    setDrawerCoversScreen(detent === "list");
    return () => {
      setDrawerCoversScreen(false);
    };
  }, [detent, setDrawerCoversScreen]);

  const order = detentOrder(focused);
  const minHeight = detentHeight(order[0], vh, fullPx);
  const height = dragHeight ?? detentHeight(detent, vh, fullPx);

  const onTouchStart = (event: TouchEvent) => {
    const startHeight = containerRef.current?.offsetHeight ?? detentHeight(detent, vh, fullPx);
    dragStart.current = { y: event.touches[0].clientY, h: startHeight };
    dragHeightRef.current = startHeight;
    setDragHeight(startHeight);
  };

  const onTouchMove = (event: TouchEvent) => {
    const start = dragStart.current;
    if (start === null) return;
    const dy = event.touches[0].clientY - start.y;
    // Drag up (negative dy) grows the sheet; clamp between the smallest detent and full screen.
    const next = Math.min(Math.max(start.h - dy, minHeight), vh);
    dragHeightRef.current = next;
    setDragHeight(next);
  };

  const onTouchEnd = (event: TouchEvent) => {
    const start = dragStart.current;
    dragStart.current = null;
    setDragHeight(null);
    if (start === null) return;
    const dy = event.changedTouches[0].clientY - start.y;
    if (Math.abs(dy) < TAP_SLOP_PX) return; // a tap — let the grip's onClick handle it
    event.preventDefault(); // suppress the synthesized tap-toggle after a real swipe
    setDetent(nearestDetent(dragHeightRef.current, order, vh, fullPx));
  };

  const dragHandlers = { onTouchStart, onTouchMove, onTouchEnd };

  return (
    <div
      ref={containerRef}
      className={`mdrawer mdrawer--${detent}${dragHeight !== null ? " mdrawer--dragging" : ""}`}
      style={{ height }}
      data-testid="mobile-drawer"
    >
      <button
        ref={gripRef}
        type="button"
        className="mdrawer__grip"
        aria-label={detent === "list" ? "Collapse panel" : "Expand panel"}
        aria-expanded={detent === "list"}
        onClick={() => {
          // Step up one detent per tap, cycling back to the base from the top: a focused
          // site goes minimized → full → list → minimized; idle goes peek → list → peek.
          const index = order.indexOf(detent);
          setDetent(order[(index + 1) % order.length]);
        }}
        {...dragHandlers}
      >
        <span className="mdrawer__grip-bar" aria-hidden />
      </button>

      <div className="mdrawer__body">
        {detent === "list" ? (
          <SiteTable
            onPick={() => {
              setDetent("minimized");
            }}
          />
        ) : detent === "full" ? (
          // No inner scroll: the sheet is sized to this content (see the measure effect),
          // and the drag handlers make a swipe here move the whole sheet to a detent.
          <div className="mdrawer__full" ref={fullRef} {...dragHandlers}>
            <PropertiesPanel />
          </div>
        ) : detent === "minimized" && scene ? (
          <div className="mdrawer__mini" {...dragHandlers}>
            <span className="mdrawer__mini-title">{scene.siteName ?? "Impact site"}</span>
            <ViewToggle />
          </div>
        ) : (
          <button
            type="button"
            className="mdrawer__peek"
            onClick={() => {
              setDetent("list");
            }}
            {...dragHandlers}
          >
            <img
              className="mdrawer__peek-logo"
              src="/brand/logo-light.png"
              alt=""
              width={34}
              height={34}
            />
            <span className="mdrawer__peek-text">
              <span className="mdrawer__peek-title">Deep Scatter</span>
              <span className="mdrawer__peek-hint">Search impact sites — swipe up</span>
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
