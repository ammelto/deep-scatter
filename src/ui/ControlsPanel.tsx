import { useMemo, useState } from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import {
  atmosphereAtom,
  flySceneAtom,
  hasStrewnfieldAtom,
  landingsAtom,
  metbullSitesAtom,
  showAgeBarsAtom,
  showMetbullAtom,
  showPointsAtom,
} from "../state/atoms";
import { flyToLanding } from "../scene/flyTo";

/**
 * Rendering 30k+ rows would choke the DOM, so the list is capped: search narrows
 * the dataset and only the first slice is shown, with a count of the rest.
 */
const MAX_RESULTS = 100;

/**
 * A plain HTML overlay (not inside the Canvas) that edits the jotai atoms and
 * lets the user find a meteorite site by name. Writes here flow store →
 * globeConfigSystem → entities → three-globe, with no direct reference to the
 * scene. Picking a site from the list takes the same fly-in path as clicking its
 * disc on the globe (see `flyToLanding`).
 */
export function ControlsPanel() {
  const [atmosphere, setAtmosphere] = useAtom(atmosphereAtom);
  const [showPoints, setShowPoints] = useAtom(showPointsAtom);
  const [showAgeBars, setShowAgeBars] = useAtom(showAgeBarsAtom);
  const [showMetbull, setShowMetbull] = useAtom(showMetbullAtom);
  const [hasStrewnfield, setHasStrewnfield] = useAtom(hasStrewnfieldAtom);
  const landings = useAtomValue(landingsAtom);
  const metbullSites = useAtomValue(metbullSitesAtom);
  const setFlyScene = useSetAtom(flySceneAtom);
  const [query, setQuery] = useState("");

  const strewnfieldCount = useMemo(
    () => landings.filter((landing) => landing.has_strewnfield).length,
    [landings],
  );

  // The sites matching the current search + strewnfield filter. The strewnfield
  // filter mirrors `hasStrewnfieldAtom`, which the points layer also reads, so the
  // list and the globe markers always show the same subset.
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return landings.filter((landing) => {
      if (hasStrewnfield && !landing.has_strewnfield) return false;
      return needle === "" || landing.name.toLowerCase().includes(needle);
    });
  }, [landings, hasStrewnfield, query]);

  const shown = matches.slice(0, MAX_RESULTS);

  return (
    <div className="panel">
      <h1 className="panel__title">Paradigm</h1>
      <p className="panel__subtitle">globe.gl · R3F · ECS · jotai</p>

      <input
        type="search"
        className="panel__search"
        placeholder="Search impact sites…"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
        }}
      />

      <label className="panel__row">
        <input
          type="checkbox"
          checked={hasStrewnfield}
          onChange={(event) => {
            setHasStrewnfield(event.target.checked);
          }}
        />
        <span>
          Has strewnfield
          {strewnfieldCount > 0 && (
            <span className="panel__count panel__count--strewnfield">
              {" "}
              · {strewnfieldCount.toLocaleString()}
            </span>
          )}
        </span>
      </label>

      <ul className="panel__list">
        {shown.map((landing) => (
          <li key={landing.id}>
            <button
              type="button"
              className="panel__site"
              onClick={() => {
                flyToLanding(landing, setFlyScene);
              }}
            >
              <span className="panel__site-name">{landing.name}</span>
              <span className="panel__site-meta">
                {landing.year ?? "—"}
                {landing.has_strewnfield && " · strewn field"}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="panel__list-meta">
        {matches.length === 0
          ? "No impact sites match"
          : matches.length > shown.length
            ? `Showing ${shown.length.toLocaleString()} of ${matches.length.toLocaleString()}`
            : `${matches.length.toLocaleString()} impact ${matches.length === 1 ? "site" : "sites"}`}
        {landings.length > 0 && (
          <span className="panel__count panel__count--landings">
            {" "}
            · {landings.length.toLocaleString()} total
          </span>
        )}
      </p>

      <label className="panel__row">
        <input
          type="checkbox"
          checked={showPoints}
          onChange={(event) => {
            setShowPoints(event.target.checked);
          }}
        />
        <span>Landings</span>
      </label>

      <label className="panel__row">
        <input
          type="checkbox"
          checked={showMetbull}
          onChange={(event) => {
            setShowMetbull(event.target.checked);
          }}
        />
        <span>
          Met Bull sites
          {metbullSites.length > 0 && (
            <span className="panel__count panel__count--metbull">
              {" "}
              · {metbullSites.length.toLocaleString()}
            </span>
          )}
        </span>
      </label>

      <label className="panel__row">
        <input
          type="checkbox"
          checked={atmosphere}
          onChange={(event) => {
            setAtmosphere(event.target.checked);
          }}
        />
        <span>Atmosphere</span>
      </label>

      <label className="panel__row">
        <input
          type="checkbox"
          checked={showAgeBars}
          onChange={(event) => {
            setShowAgeBars(event.target.checked);
          }}
        />
        <span>Age bars</span>
      </label>

      <p className="panel__hint">Pick a site to fly in · scroll to zoom</p>
      <p className="panel__attribution">
        Imagery © Esri · Basemap © Stadia Maps, OpenMapTiles, OSM
      </p>
    </div>
  );
}
