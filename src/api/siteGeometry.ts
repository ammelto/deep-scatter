/**
 * Client for the service's per-site trajectory bundle (`/api/site-geometry/{name}`).
 * Fetched on demand when the globe starts a scene for a site; the scene draws the
 * dark-flight paths, ground ellipse, and entry wedge from it. In dev the request
 * goes through the Vite `/api` proxy; override the origin with `VITE_SERVICE_URL`.
 */

/** Mass-weighted Gaussian footprint of the field's landings, in ENU metres. */
export type FootprintEllipse = {
  center_e_m: number;
  center_n_m: number;
  semi_major_m: number;
  semi_minor_m: number;
  bearing_deg: number;
};

/**
 * A representative Tier-2 (resolvable) field for the sanity check (model.md §9/§10):
 * the label's azimuth wedge (mean α ± Δ) and the recovered, mass-sorted scatter that
 * should pin it. `landings` are kept fragments as `[E_m, N_m, mass_kg|null]`.
 */
export type SampleField = {
  alpha_deg: number;
  theta_deg: number;
  wedge_halfwidth_deg: number;
  bearing_deg: number;
  aspect_ratio: number;
  tier: number;
  n_kept: number;
  landings: [number, number, number | null][];
};

/**
 * A NASA site's best-guess entry cone (training.md §1): a directional wedge centred on
 * the prevailing-wind bearing (`center_dir_deg`, the pose proxy) with a wide azimuth
 * half-width, the entry-elevation prior, and an expected footprint scale. Served for the
 * many NASA falls that have no fireball-measured trajectory (so no `sample_field`).
 */
export type SiteCone = {
  center_dir_deg: number;
  azimuth_spread_deg: number;
  theta0_deg: number;
  theta_min_deg: number;
  theta_max_deg: number;
  footprint_semi_major_m: number;
  footprint_semi_minor_m: number;
  footprint_aspect: number;
  wind_speed_ms: number;
  mass_total_g: number;
  mass_source: string;
  confidence_tier: string;
};

/**
 * The predictor's geolocated strewn-field probability field for a site (from the
 * inference-engine Space). `cells` are sparse `[e_m, n_m, prob]` ground offsets in the
 * site's ENU frame — the same frame the recovered-stone scatter uses — so the globe
 * paints them as a heatmap. Near-zero tail cells are dropped upstream.
 */
export type Heatmap = {
  grid: number;
  cell_m: number;
  cells: [number, number, number][];
  peak?: [number, number, number] | null;
};

/**
 * What the globe renders for one selected site: either a metbull Tier-2 `sample_field`
 * (with its `ellipse`) or a NASA best-guess `cone` — exactly one is present.
 * `recoverable === false` means the site has too little mass to be worth hunting (drives
 * the warning). The predicted `heatmap` is *not* here — it's fetched separately via
 * `fetchSiteHeatmap`, since inference can be slow and must not block the scene.
 */
export type SiteGeometry = {
  name: string;
  origin: { lat: number; lng: number };
  atmo_tier: string;
  wind_enu_ms: [number, number];
  sample_field?: SampleField | null;
  ellipse?: FootprintEllipse | null;
  cone?: SiteCone | null;
  recoverable?: boolean | null;
};

const BASE = import.meta.env.VITE_SERVICE_URL ?? "";

/**
 * Fetch one site's geometry by name. Returns null on 404 (sites with neither a metbull
 * sample field nor a precomputed cone), so callers fall back to the generic prior cone;
 * other failures throw.
 *
 * Also returns null when the body matches neither shape — e.g. a stale backend serving an
 * unrecognised schema. The renderers dereference either `sample_field.landings` or
 * `cone`, so degrade to the fallback rather than handing them an object that crashes the
 * scene.
 */
export async function fetchSiteGeometry(
  name: string,
  signal?: AbortSignal,
): Promise<SiteGeometry | null> {
  const res = await fetch(`${BASE}/api/site-geometry/${encodeURIComponent(name)}`, { signal });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`site geometry request failed: ${String(res.status)} ${res.statusText}`);
  }
  const body: unknown = await res.json();
  if (!isSiteGeometry(body)) {
    console.error(`site geometry for ${name} has an unexpected shape; ignoring`);
    return null;
  }
  return body;
}

/**
 * Fetch the predicted strewn-field heatmap for one site from the dedicated, longer-running
 * endpoint (`/api/site-geometry/{name}/heatmap`). This is the slow, inference-backed call,
 * kept separate from the geometry so the scene never blocks on it.
 *
 * Returns the heatmap on success, or `null` when the site has no predictable heatmap (404:
 * no recoverable cone). Throws on other failures — notably 503, when inference is
 * configured but unavailable — so the caller can show an "unavailable" state distinct from
 * "this site simply has none".
 */
export async function fetchSiteHeatmap(
  name: string,
  signal?: AbortSignal,
): Promise<Heatmap | null> {
  const res = await fetch(`${BASE}/api/site-geometry/${encodeURIComponent(name)}/heatmap`, {
    signal,
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`site heatmap request failed: ${String(res.status)} ${res.statusText}`);
  }
  const body: unknown = await res.json();
  if (!isHeatmap(body)) {
    throw new Error(`site heatmap for ${name} has an unexpected shape`);
  }
  return body;
}

/** Narrow a parsed response to a `Heatmap`: a grid, cell size, and a cells array. */
function isHeatmap(value: unknown): value is Heatmap {
  if (typeof value !== "object" || value === null) return false;
  const obj = value as { grid?: unknown; cell_m?: unknown; cells?: unknown };
  return typeof obj.grid === "number" && typeof obj.cell_m === "number" && Array.isArray(obj.cells);
}

/** Narrow a parsed response to `SiteGeometry`: a sample field (with landings) or a cone. */
function isSiteGeometry(value: unknown): value is SiteGeometry {
  if (typeof value !== "object" || value === null) return false;
  const field = (value as { sample_field?: unknown }).sample_field;
  const hasSampleField =
    typeof field === "object" &&
    field !== null &&
    Array.isArray((field as { landings?: unknown }).landings);
  const cone = (value as { cone?: unknown }).cone;
  const hasCone = typeof cone === "object" && cone !== null;
  return hasSampleField || hasCone;
}
