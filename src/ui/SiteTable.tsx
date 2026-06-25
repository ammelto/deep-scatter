import { useMemo, useState } from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type Row,
  type SortingState,
} from "@tanstack/react-table";
import { flySceneAtom, landingsAtom, metbullSitesAtom, siteFiltersAtom } from "../state/atoms";
import { fmtMass, mergeSites, siteMatches, type Site, type SiteFilters } from "../state/sites";
import { flyToSite } from "../scene/flyTo";

// Filtering narrows the full dataset and the table sorts the whole match set, but
// only the top slice is put in the DOM — rendering every row would choke it. The
// footer reports how many more matched beyond this cap.
const MAX_ROWS = 200;

const columnHelper = createColumnHelper<Site>();

// Columns are defined once at module scope so their identity is stable across
// renders (cell renderers read only `row.original` + module helpers, never closure
// state). The narrow four-column set (name/year/class/mass) fits the drawer without
// a horizontal scroll; fall / recoverability / strewn field / source are expressed
// as filter chips instead of columns. Nullish year/mass sort to the end.
const columns = [
  columnHelper.accessor("name", { header: "Name", cell: (info) => info.getValue() }),
  columnHelper.accessor((row) => row.year ?? undefined, {
    id: "year",
    header: "Year",
    sortUndefined: "last",
    cell: (info) => info.getValue() ?? "—",
  }),
  columnHelper.accessor((row) => row.recclass ?? undefined, {
    id: "recclass",
    header: "Class",
    sortUndefined: "last",
    cell: (info) => info.getValue() ?? "—",
  }),
  columnHelper.accessor((row) => row.mass ?? undefined, {
    id: "mass",
    header: "Mass",
    sortUndefined: "last",
    cell: (info) => fmtMass(info.getValue() ?? null),
  }),
];

/**
 * The left drawer: a full-height sort-and-find table over every meteorite site —
 * the NASA landings and the Meteoritical Bulletin observed falls merged into one
 * list (deduped by name; see `mergeSites`). Search narrows by name; the filter
 * chips subset by source, recoverability, a mapped strewn field, observed-fall, and
 * which data each record carries; column headers sort. Picking a row flies the
 * camera in — the same path a disc click on the globe takes, using each site's
 * `tileId` so dual-source falls fly into their richer metbull cone. The filter
 * state lives in `siteFiltersAtom`, which the globe marker layers also read, so the
 * table and the markers always show the same subset.
 */
export function SiteTable() {
  const landings = useAtomValue(landingsAtom);
  const metbullSites = useAtomValue(metbullSitesAtom);
  const setFlyScene = useSetAtom(flySceneAtom);
  const [filters, setFilters] = useAtom(siteFiltersAtom);
  const [sorting, setSorting] = useState<SortingState>([{ id: "name", desc: false }]);

  // Every site, NASA + metbull, merged once and deduped by name.
  const sites = useMemo(() => mergeSites(landings, metbullSites), [landings, metbullSites]);

  const nasaCount = useMemo(() => sites.filter((site) => site.sources.nasa).length, [sites]);
  const metbullCount = useMemo(() => sites.filter((site) => site.sources.metbull).length, [sites]);
  const strewnfieldCount = useMemo(
    () => sites.filter((site) => site.has_strewnfield).length,
    [sites],
  );

  // The match set for the current search + chips, shared with the globe via the
  // same predicate. The table sorts this, then caps the rendered slice.
  const filtered = useMemo(
    () => sites.filter((site) => siteMatches(site, filters)),
    [sites, filters],
  );

  const table = useReactTable({
    data: filtered,
    columns,
    state: { sorting },
    getRowId: (site) => site.key,
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const rows = table.getRowModel().rows;
  const shown = rows.slice(0, MAX_ROWS);

  const setFlag = (key: keyof SiteFilters, value: boolean) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };
  const setSource = (key: keyof SiteFilters["sources"], value: boolean) => {
    setFilters((prev) => ({ ...prev, sources: { ...prev.sources, [key]: value } }));
  };

  return (
    <div className="panel">
      <header className="panel__head">
        <h1 className="panel__title">Paradigm</h1>
        <p className="panel__subtitle">Find a meteorite site · sort, filter, fly in</p>
      </header>

      <input
        type="search"
        className="panel__search"
        placeholder="Search impact sites…"
        value={filters.query}
        onChange={(event) => {
          const query = event.target.value;
          setFilters((prev) => ({ ...prev, query }));
        }}
      />

      <div className="sites__filters">
        <FilterChip
          label="NASA"
          checked={filters.sources.nasa}
          onChange={(value) => {
            setSource("nasa", value);
          }}
          badge={<CountBadge className="panel__count--landings" count={nasaCount} />}
        />
        <FilterChip
          label="Met Bull"
          checked={filters.sources.metbull}
          onChange={(value) => {
            setSource("metbull", value);
          }}
          badge={<CountBadge className="panel__count--metbull" count={metbullCount} />}
        />
        <FilterChip
          label="Has strewnfield"
          checked={filters.hasStrewnfield}
          onChange={(value) => {
            setFlag("hasStrewnfield", value);
          }}
          badge={<CountBadge className="panel__count--strewnfield" count={strewnfieldCount} />}
        />
        <FilterChip
          label="Recoverable"
          checked={filters.recoverable}
          onChange={(value) => {
            setFlag("recoverable", value);
          }}
        />
        <FilterChip
          label="Observed fall"
          checked={filters.observedFall}
          onChange={(value) => {
            setFlag("observedFall", value);
          }}
        />
        <FilterChip
          label="Has mass"
          checked={filters.hasMass}
          onChange={(value) => {
            setFlag("hasMass", value);
          }}
        />
        <FilterChip
          label="Has year"
          checked={filters.hasYear}
          onChange={(value) => {
            setFlag("hasYear", value);
          }}
        />
        <FilterChip
          label="Has class"
          checked={filters.hasClass}
          onChange={(value) => {
            setFlag("hasClass", value);
          }}
        />
      </div>

      <div className="sites__table-wrap">
        <table className="sites__table">
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <th
                    key={header.id}
                    className="sites__th"
                    onClick={header.column.getToggleSortingHandler()}
                  >
                    {flexRender(header.column.columnDef.header, header.getContext())}
                    <span className="sites__sort">
                      {SORT_GLYPH[header.column.getIsSorted() || "none"]}
                    </span>
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {shown.map((row) => (
              <SiteRow
                key={row.id}
                row={row}
                onPick={() => {
                  const site = row.original;
                  flyToSite({ lat: site.lat, lng: site.lng }, setFlyScene, site.tileId, site.name);
                }}
              />
            ))}
          </tbody>
        </table>
      </div>

      <p className="panel__list-meta">
        {rows.length === 0
          ? "No impact sites match"
          : rows.length > shown.length
            ? `Showing ${shown.length.toLocaleString()} of ${rows.length.toLocaleString()}`
            : `${rows.length.toLocaleString()} impact ${rows.length === 1 ? "site" : "sites"}`}
        {sites.length > 0 && (
          <span className="panel__count"> · {sites.length.toLocaleString()} total</span>
        )}
      </p>

      <p className="panel__attribution">
        Imagery © Esri · Basemap © Stadia Maps, OpenMapTiles, OSM
      </p>
    </div>
  );
}

const SORT_GLYPH: Record<string, string> = { asc: "▲", desc: "▼", none: "" };

/** One clickable site row; flies the camera in on click (or Enter/Space). */
function SiteRow({ row, onPick }: { row: Row<Site>; onPick: () => void }) {
  return (
    <tr
      className="panel__site"
      role="button"
      tabIndex={0}
      onClick={onPick}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onPick();
        }
      }}
    >
      {row.getVisibleCells().map((cell) => (
        <td key={cell.id} className="sites__td">
          {flexRender(cell.column.columnDef.cell, cell.getContext())}
        </td>
      ))}
    </tr>
  );
}

/** A labelled checkbox used for the source + data-availability filter chips. */
function FilterChip({
  label,
  checked,
  onChange,
  badge,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  badge?: React.ReactNode;
}) {
  return (
    <label className="sites__chip">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span>
        {label}
        {badge}
      </span>
    </label>
  );
}

/** The small count badge on a filter chip; renders nothing until its count is known. */
function CountBadge({ className, count }: { className: string; count: number }) {
  if (count <= 0) return null;
  return <span className={`panel__count ${className}`}> · {count.toLocaleString()}</span>;
}
