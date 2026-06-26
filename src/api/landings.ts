/**
 * Client for the Python middleware (`/service`). It owns the NASA fetch + join;
 * the frontend just asks for globe-ready landings. In dev the request goes to
 * `/api/landings`, which Vite proxies to the service (see vite.config.ts);
 * override the origin with `VITE_SERVICE_URL` when not using the proxy.
 */

/** One stone of a strewn field: where a fragment fell and how heavy it was. */
export type StrewnfieldStone = {
  lat: number;
  lng: number;
  mass: number | null;
};

/** The mapped footprint of a fall — its recovered stones. */
export type Strewnfield = {
  stones: StrewnfieldStone[];
};

/** One meteorite landing, mirroring the service's `Landing` model. */
export type Landing = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  mass: number | null;
  recclass: string | null;
  fall: string | null;
  year: number | null;
  // Strewnfield geometry from the Meteoritical Bulletin scrape; present for only
  // a handful of falls. `has_strewnfield` is the cheap key the UI filter uses.
  has_strewnfield: boolean;
  strewnfield: Strewnfield | null;
};

type LandingsResponse = {
  count: number;
  landings: Landing[];
};

const BASE = import.meta.env.VITE_SERVICE_URL ?? "";

/** Fetch every placeable landing from the service. */
export async function fetchLandings(signal?: AbortSignal): Promise<Landing[]> {
  const res = await fetch(`${BASE}/api/landings`, { signal });
  if (!res.ok) {
    throw new Error(`landings request failed: ${String(res.status)} ${res.statusText}`);
  }
  const body = (await res.json()) as LandingsResponse;
  return body.landings;
}
