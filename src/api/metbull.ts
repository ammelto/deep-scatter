/**
 * Client for the service's Meteoritical Bulletin seed sites (`/api/metbull-sites`).
 * These are observed falls re-derived offline from the archived metbull records;
 * the globe shows them as a toggleable reference layer beside the NASA landings.
 * In dev the request goes through the Vite `/api` proxy (see vite.config.ts);
 * override the origin with `VITE_SERVICE_URL` when not using the proxy.
 */

/** One Meteoritical Bulletin observed-fall site, mirroring the service's `MetbullSite`. */
export type MetbullSite = {
  name: string;
  lat: number;
  lng: number;
  year: number | null;
  fall_date: string | null;
  mass: number | null;
};

type MetbullSitesResponse = {
  count: number;
  sites: MetbullSite[];
};

const BASE = import.meta.env.VITE_SERVICE_URL ?? "";

/** Fetch every Meteoritical Bulletin seed site from the service. */
export async function fetchMetbullSites(signal?: AbortSignal): Promise<MetbullSite[]> {
  const res = await fetch(`${BASE}/api/metbull-sites`, { signal });
  if (!res.ok) {
    throw new Error(`metbull sites request failed: ${String(res.status)} ${res.statusText}`);
  }
  const body = (await res.json()) as MetbullSitesResponse;
  return body.sites;
}
