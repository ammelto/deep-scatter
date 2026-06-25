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

/** The Tier-2 sanity-check bundle the globe renders for one selected site. */
export type SiteGeometry = {
  name: string;
  origin: { lat: number; lng: number };
  atmo_tier: string;
  wind_enu_ms: [number, number];
  sample_field: SampleField;
  ellipse: FootprintEllipse;
};

const BASE = import.meta.env.VITE_SERVICE_URL ?? "";

/**
 * Fetch one site's trajectory bundle by name. Returns null on 404 (sites without
 * committed geometry — e.g. NASA landings outside the metbull seed set), so callers
 * can fall back to the prior cone; other failures throw.
 *
 * Also returns null when the body doesn't match the current shape (no
 * `sample_field`) — e.g. a stale backend still serving the pre-Tier-2 schema. The
 * renderer dereferences `sample_field.landings`, so degrade to the fallback cone
 * rather than handing it an object that crashes the scene.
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
    console.error(`site geometry for ${name} has an unexpected shape (no sample_field); ignoring`);
    return null;
  }
  return body;
}

/** Narrow a parsed response to `SiteGeometry`, guarding the fields the scene reads. */
function isSiteGeometry(value: unknown): value is SiteGeometry {
  if (typeof value !== "object" || value === null) return false;
  const field = (value as { sample_field?: unknown }).sample_field;
  return (
    typeof field === "object" &&
    field !== null &&
    Array.isArray((field as { landings?: unknown }).landings)
  );
}
