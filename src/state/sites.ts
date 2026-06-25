/**
 * The unified site model and the single filter predicate shared by the search
 * table and the globe marker layers, so the two never drift. A "site" is one
 * meteorite fall as the UI shows it: NASA landings (`/api/landings`) and the
 * Meteoritical Bulletin observed falls (`/api/metbull-sites`) merged into one
 * list, deduped by name. The table renders the merged rows; each globe layer
 * filters its own native array through the identical predicate, so flipping a
 * filter chip subsets the table and the globe in lockstep.
 */

import type { Landing, Strewnfield } from "../api/landings";
import type { MetbullSite } from "../api/metbull";

// Total mass (g) at/above which a fall has enough material to be worth hunting —
// mirrors the service's `_RECOVERABLE_MIN_TOTAL_G`. Falls with no reported mass
// fall back to the same default the service uses (`_DEFAULT_MASS_G`), so a row's
// verdict matches the scene's recoverability warning rather than drifting from it.
const RECOVERABLE_MIN_TOTAL_G = 1000;
const DEFAULT_MASS_G = 1000;

/** Which dataset(s) a site came from. A fall can be in both. */
export type SiteSources = { nasa: boolean; metbull: boolean };

const NASA_ONLY: SiteSources = { nasa: true, metbull: false };
const METBULL_ONLY: SiteSources = { nasa: false, metbull: true };

/**
 * One merged meteorite fall as the UI shows it. Carries the union of the NASA and
 * metbull fields plus `sources` (for the source filter) and `tileId` — the id used
 * to tag terrain tiles and fetch the cone wedge when the site is flown into.
 */
export type Site = {
  key: string;
  name: string;
  lat: number;
  lng: number;
  mass: number | null;
  recclass: string | null;
  fall: string | null;
  year: number | null;
  has_strewnfield: boolean;
  strewnfield: Strewnfield | null;
  sources: SiteSources;
  tileId: string;
};

/** The active search + filter state, shared (via `siteFiltersAtom`) by table and globe. */
export type SiteFilters = {
  query: string;
  // Source chips. None selected means "all sources" (no source narrowing).
  sources: SiteSources;
  recoverable: boolean;
  hasMass: boolean;
  hasYear: boolean;
  hasClass: boolean;
  observedFall: boolean;
  hasStrewnfield: boolean;
};

export const NO_SITE_FILTERS: SiteFilters = {
  query: "",
  sources: { nasa: false, metbull: false },
  recoverable: false,
  hasMass: false,
  hasYear: false,
  hasClass: false,
  observedFall: false,
  hasStrewnfield: false,
};

/** Whether a fall carries enough mass to be worth hunting (mirrors the service). */
export function isRecoverable(mass: number | null): boolean {
  return (mass ?? DEFAULT_MASS_G) >= RECOVERABLE_MIN_TOTAL_G;
}

/** Grams → a compact t / kg / g label, or an em dash when the mass is unknown. */
export function fmtMass(grams: number | null): string {
  if (grams == null) return "—";
  if (grams >= 1e6) return `${(grams / 1e6).toFixed(1)} t`;
  if (grams >= 1e3) return `${(grams / 1e3).toFixed(1)} kg`;
  return `${Math.round(grams).toString()} g`;
}

/** The datum a filter reads, projected from whichever source shape it started as. */
type FilterFields = {
  name: string;
  mass: number | null;
  year: number | null;
  recclass: string | null;
  observedFall: boolean;
  hasStrewnfield: boolean;
  sources: SiteSources;
};

/**
 * The one filter predicate. Source chips are an OR over the selected datasets (none
 * selected = all); every other chip is an AND that requires the named datum, and
 * the search query matches the name. Sharing this keeps the table and the globe
 * layers showing the identical subset.
 */
function matchesFilters(fields: FilterFields, filters: SiteFilters): boolean {
  const sel = filters.sources;
  if (
    (sel.nasa || sel.metbull) &&
    !((sel.nasa && fields.sources.nasa) || (sel.metbull && fields.sources.metbull))
  ) {
    return false;
  }
  if (filters.recoverable && !isRecoverable(fields.mass)) return false;
  if (filters.hasMass && fields.mass == null) return false;
  if (filters.hasYear && fields.year == null) return false;
  if (filters.hasClass && fields.recclass == null) return false;
  if (filters.observedFall && !fields.observedFall) return false;
  if (filters.hasStrewnfield && !fields.hasStrewnfield) return false;
  const needle = filters.query.trim().toLowerCase();
  return needle === "" || fields.name.toLowerCase().includes(needle);
}

/** Predicate for a raw NASA landing (the white globe layer). */
export function landingMatches(landing: Landing, filters: SiteFilters): boolean {
  return matchesFilters(
    {
      name: landing.name,
      mass: landing.mass,
      year: landing.year,
      recclass: landing.recclass,
      observedFall: landing.fall === "Fell",
      hasStrewnfield: landing.has_strewnfield,
      sources: NASA_ONLY,
    },
    filters,
  );
}

/** Predicate for a raw metbull site (the amber globe layer). Metbull rows are all
 * observed falls and carry no class or mapped strewn field. */
export function metbullMatches(site: MetbullSite, filters: SiteFilters): boolean {
  return matchesFilters(
    {
      name: site.name,
      mass: site.mass,
      year: site.year,
      recclass: null,
      observedFall: true,
      hasStrewnfield: false,
      sources: METBULL_ONLY,
    },
    filters,
  );
}

/** Predicate for a merged table row. */
export function siteMatches(site: Site, filters: SiteFilters): boolean {
  return matchesFilters(
    {
      name: site.name,
      mass: site.mass,
      year: site.year,
      recclass: site.recclass,
      observedFall: site.fall === "Fell",
      hasStrewnfield: site.has_strewnfield,
      sources: site.sources,
    },
    filters,
  );
}

/**
 * Merge NASA landings and metbull observed falls into one list, deduped by name
 * (case-insensitive). Where a fall appears in both, the NASA record supplies the
 * richer display fields (class, mapped strewn field), but the metbull identity wins
 * for `tileId`/coordinates — its site-specific cone wedge is the more accurate one
 * to fly into. Metbull-only falls (no NASA match) are added as their own rows.
 */
export function mergeSites(landings: readonly Landing[], metbull: readonly MetbullSite[]): Site[] {
  const byName = new Map<string, Site>();
  for (const landing of landings) {
    byName.set(landing.name.toLowerCase(), {
      key: `nasa:${landing.id}`,
      name: landing.name,
      lat: landing.lat,
      lng: landing.lng,
      mass: landing.mass,
      recclass: landing.recclass,
      fall: landing.fall,
      year: landing.year,
      has_strewnfield: landing.has_strewnfield,
      strewnfield: landing.strewnfield,
      sources: { nasa: true, metbull: false },
      tileId: landing.id,
    });
  }
  for (const site of metbull) {
    const key = site.name.toLowerCase();
    const existing = byName.get(key);
    if (existing) {
      existing.sources.metbull = true;
      // Prefer the metbull identity + coordinates for the more accurate cone wedge.
      existing.key = `metbull:${site.name}`;
      existing.tileId = `metbull:${site.name}`;
      existing.lat = site.lat;
      existing.lng = site.lng;
      // Fill any gaps NASA left; its class/strewn field stay authoritative.
      existing.mass ??= site.mass;
      existing.year ??= site.year;
      existing.fall ??= "Fell";
    } else {
      byName.set(key, {
        key: `metbull:${site.name}`,
        name: site.name,
        lat: site.lat,
        lng: site.lng,
        mass: site.mass,
        recclass: null,
        fall: "Fell",
        year: site.year,
        has_strewnfield: false,
        strewnfield: null,
        sources: { nasa: false, metbull: true },
        tileId: `metbull:${site.name}`,
      });
    }
  }
  return [...byName.values()];
}
