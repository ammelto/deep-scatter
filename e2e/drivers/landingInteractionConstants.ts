// Mouse-wheel ticks per zoom step. OrbitControls dollies toward the globe centre;
// negative deltaY zooms in, positive zooms out.
export const WHEEL_TICK = 120;

// The heavy 32k-instance scene makes a hover register slowly (raycast + React
// re-render), so the tooltip can take several seconds to appear. Measured ~4.5s.
export const TOOLTIP_WAIT_MS = 8_000;

// Markers to try clicking before giving up on a fly-in, and the change fraction
// that distinguishes a real fly-in from a missed click. The entry-cone camera
// frames the whole cone at ~40° with visible sky, so the globe→cone transition
// changes fewer pixels than a tight terrain fill would.
export const FLY_ATTEMPTS = 5;
export const FLY_MIN_CHANGE = 0.35;

// How far off the centred site we hover at a deep scene step. Well outside the pinpoint
// marker (and past the product's on-screen pick floor), so a correctly-sized pick area
// selects nothing — only a desync would still select the site from here.
export const DEEP_PROBE_OFFSET_PX = 45;

// Budget for the centred site to settle onto screen centre after a phase change, where
// we re-hover until the camera ease (and heatmap) finish and the marker selects.
export const DEEP_CONTROL_SETTLE_MS = 20_000;

// How long `stallSceneTiles` holds each basemap-patch tile before answering it. Long enough
// to outlast a full fly-in + the loading-animation measurement, so the heatmap overlay never
// settles out of its loading look mid-test.
export const TILE_STALL_MS = 60_000;

// Fraction of sampled pixels allowed to differ between consecutive frames before
// the view counts as "still".
export const SETTLE_MAX_CHANGED_FRACTION = 0.01;

/** Minimum background spike above the first cone view to count as a globe reset. */
export const RESELECT_GLOBE_SPIKE_MIN = 0.06;

/** Minimum canvas change for a nearby reselect that skips the globe excursion. */
export const NEARBY_RESELECT_MIN_CHANGE = 0.08;
