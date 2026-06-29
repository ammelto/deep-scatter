import { useAtom, useAtomValue } from "jotai";
import {
  drawerCoversScreenAtom,
  flySceneAtom,
  sceneTilesLoadingAtom,
  siteGeometryAtom,
  strewnHeatmapAtom,
  type FlyPhase,
} from "../state/atoms";
import type { SiteCone, SiteGeometry } from "../api/siteGeometry";
import {
  CONE_BURST_ALTITUDE_KM,
  CONE_THETA0_DEG,
  CONE_THETA_MAX_DEG,
  CONE_THETA_MIN_DEG,
  coneRimRadiusKm,
} from "../scene/cone/coneModel";
import { useIsMobile } from "./useIsMobile";

/** The two camera views the panel toggles between (exit isn't a view). */
const VIEWS: { phase: Exclude<FlyPhase, "exit">; label: string }[] = [
  { phase: "cone", label: "Entry cone" },
  { phase: "field", label: "Strewn field" },
];

/**
 * The numbers behind whatever the user just flew into, shown as a properties panel
 * for the active scene: a NASA best-guess cone (`SiteConeWedge`) → a wind-aligned
 * directional cone or an isotropic mass-scaled footprint; a metbull observed fall → a
 * brief note (its old sample-field scatter was synthetic and is gone); or, while a fetch
 * is in flight or the name is unknown, the generic prior cone (`UncertaintyCone`). Every
 * site also gets the predicted strewn-field heatmap (`StrewnHeatmap`), whose load state
 * shows here via `HeatmapStatus`.
 *
 * Also the home for the scene's site-level controls (unified here rather than a separate
 * floating bar): the `ViewToggle` that flips the scripted camera between the entry-cone
 * and strewn-field views (`flySceneAtom.phase`, driven by `cameraFlySystem`), and the
 * close button that exits the scene back to the globe.
 *
 * The drawn-vs-shown split keys off the same `siteGeometryAtom` the renderers use, so
 * the panel never describes a shape that isn't visible. Plain HTML overlay, like
 * `SiteTable`.
 */
export function PropertiesPanel() {
  const [scene, setScene] = useAtom(flySceneAtom);
  const bundle = useAtomValue(siteGeometryAtom);
  const isMobile = useIsMobile();

  if (!scene) return null;

  const title = scene.siteName ?? "Impact site";
  const { lat, lng } = scene.target;
  const exiting = scene.phase === "exit";

  return (
    <div className="props" data-testid="properties-panel">
      <div className="props__header">
        <div className="props__heading">
          <h2 className="props__title">{title}</h2>
          <p className="props__coords">
            {fmtLat(lat)} · {fmtLng(lng)}
          </p>
        </div>
        {/* On mobile the fixed upper-left ExitButton handles exit; on desktop it lives here. */}
        {!isMobile && (
          <button
            type="button"
            className="props__close"
            aria-label="Exit scene"
            disabled={exiting}
            onClick={() => {
              setScene({ ...scene, phase: "exit" });
            }}
          >
            ×
          </button>
        )}
      </div>

      <ViewToggle />

      {bundle?.recoverable === false && (
        <p className="props__warning" data-testid="recoverability-warning">
          Too little mass to recover.
        </p>
      )}
      {bundle?.cone ? (
        <ConeMath bundle={bundle} cone={bundle.cone} />
      ) : bundle?.sample_field ? (
        <ObservedFallMath bundle={bundle} />
      ) : (
        <PriorConeMath />
      )}
      <HeatmapStatus />
    </div>
  );
}

/**
 * The scene's camera-view switcher (cone ⇄ field), setting `flySceneAtom.phase`. Shared by
 * the desktop `PropertiesPanel` and the mobile drawer's minimized bar, so both flip the
 * scripted camera the same way. Renders nothing when no scene is active.
 */
export function ViewToggle() {
  const [scene, setScene] = useAtom(flySceneAtom);
  if (!scene) return null;

  const { phase } = scene;
  const exiting = phase === "exit";

  return (
    <div className="props__views" role="group" aria-label="Camera view">
      {VIEWS.map((view) => {
        const active = phase === view.phase;
        return (
          <button
            key={view.phase}
            type="button"
            data-testid={`view-toggle-${view.phase}`}
            className={"props__view" + (active ? " props__view--active" : "")}
            aria-pressed={active}
            disabled={exiting || active}
            onClick={() => {
              setScene({ ...scene, phase: view.phase });
            }}
          >
            {view.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The scene's exit control: a fixed square button in the screen's upper-left that flies the
 * camera back out to the globe (`flySceneAtom.phase = "exit"`). Lives at the app root rather
 * than inside the panel so it stays reachable in every layout — including the mobile drawer's
 * minimized detent, where the panel isn't shown. Renders nothing when no scene is active.
 */
export function ExitButton() {
  const [scene, setScene] = useAtom(flySceneAtom);
  const drawerCoversScreen = useAtomValue(drawerCoversScreenAtom);
  // Hidden while the mobile sheet is expanded full-screen, where it would overlap the list.
  if (!scene || drawerCoversScreen) return null;

  const exiting = scene.phase === "exit";
  return (
    <button
      type="button"
      className="exit-button"
      aria-label="Exit scene"
      disabled={exiting}
      onClick={() => {
        setScene({ ...scene, phase: "exit" });
      }}
    >
      ×
    </button>
  );
}

/**
 * The predicted strewn-field heatmap's load state, fetched separately from the geometry
 * (inference is slow). Mirrors `strewnHeatmapAtom`, which `StrewnHeatmap` owns: a spinner
 * while predicting, a quiet confirmation once it's painted, or an unavailable note if the
 * inference engine couldn't be reached. Renders nothing when there's nothing to predict.
 */
function HeatmapStatus() {
  const { status } = useAtomValue(strewnHeatmapAtom);
  const sceneTilesLoading = useAtomValue(sceneTilesLoadingAtom);

  // Stay in the loading state until the prediction *and* the fly-in basemap patches under it are
  // all in — even when inference returns first — mirroring the overlay's held animation
  // (StrewnHeatmap), so the heatmap doesn't read as "shown" over a still-loading map.
  if (status === "loading" || (status === "ready" && sceneTilesLoading)) {
    return (
      <p className="props__heatmap" data-testid="heatmap-status">
        <span className="props__spinner" aria-hidden /> Predicting fall heatmap…
      </p>
    );
  }
  if (status === "ready") {
    return (
      <p className="props__heatmap props__heatmap--ready" data-testid="heatmap-status">
        Fall-probability heatmap shown
      </p>
    );
  }
  if (status === "unavailable") {
    return (
      <p className="props__heatmap props__heatmap--error" data-testid="heatmap-status">
        Fall heatmap unavailable — prediction engine unreachable.
      </p>
    );
  }
  return null;
}

/**
 * The NASA site's best-guess entry cone (training.md §1) — the directional wedge the
 * globe draws (`SiteConeWedge`). No fireball measured the entry azimuth, so the cone is
 * centred on the prevailing-wind bearing with a wide, wind-steadiness-set spread; the
 * footprint is the Monte-Carlo scale of where fragments most likely fell.
 */
function ConeMath({ bundle, cone }: { bundle: SiteGeometry; cone: SiteCone }) {
  // Isotropic: a 'Found' meteorite with no observed fall — uniform azimuth, no wind pose,
  // just a mass-scaled circular footprint. Directional: an observed fall, wind-aligned.
  const isotropic = cone.confidence_tier === "prior_isotropic";
  const [windE, windN] = bundle.wind_enu_ms;
  const windBearing = ((Math.atan2(windE, windN) * 180) / Math.PI + 360) % 360;

  return (
    <>
      <p className="props__lead">{isotropic ? "Best-guess footprint" : "Best-guess entry cone"}</p>

      <Section label="Azimuth α">
        {isotropic ? (
          <Row term="prior" value="uniform 0–360°" />
        ) : (
          <>
            <Row term="center (wind)" value={`${fmt(cone.center_dir_deg, 0)}°`} />
            <Row term="half-width ±Δ" value={`${fmt(cone.azimuth_spread_deg, 0)}°`} />
          </>
        )}
      </Section>

      <Section label="Entry elevation θ (deg)">
        <Row term="mean θ₀" value={`${fmt(cone.theta0_deg, 0)}°`} />
        <Row
          term="range"
          value={`${fmt(cone.theta_min_deg, 0)}° – ${fmt(cone.theta_max_deg, 0)}°`}
        />
      </Section>

      <Section label={isotropic ? "Footprint (2σ)" : "Footprint (2σ) · wind"}>
        {isotropic ? (
          <Row term="radius" value={fmtKm(cone.footprint_semi_major_m * 2)} />
        ) : (
          <>
            <Row
              term="major × minor"
              value={`${fmtKm(cone.footprint_semi_major_m * 2)} × ${fmtKm(cone.footprint_semi_minor_m * 2)}`}
            />
            <Row term="aspect" value={fmt(cone.footprint_aspect, 1)} />
            <Row
              term="wind"
              value={`${fmt(cone.wind_speed_ms, 1)} m/s → ${fmt(windBearing, 0)}°`}
            />
          </>
        )}
      </Section>

      <p className="props__note">
        {isotropic
          ? "Found, not an observed fall: no trajectory, so the azimuth is a uniform prior. The mass-scaled footprint is roughly where fragments would scatter."
          : "No fireball: the azimuth is the prevailing-wind best guess (a wide prior), not a measured entry. The footprint is where fragments most likely fell."}
      </p>
    </>
  );
}

/**
 * A Meteoritical Bulletin observed fall (a `sample_field` bundle). It has no measured
 * entry cone, and its old per-stone scatter was *synthetic* — so rather than describe a
 * field we no longer draw, we name it an observed fall and let the predicted heatmap below
 * stand as the strewn-field estimate. Wind is the one real, useful number on the bundle.
 */
function ObservedFallMath({ bundle }: { bundle: SiteGeometry }) {
  const [windE, windN] = bundle.wind_enu_ms;
  const windSpeed = Math.hypot(windE, windN);
  // Bearing the wind blows toward, clockwise from north (ENU east/north order).
  const windBearing = ((Math.atan2(windE, windN) * 180) / Math.PI + 360) % 360;

  return (
    <>
      <p className="props__lead">Observed fall</p>

      <Section label="Near-surface wind">
        <Row term="speed → bearing" value={`${fmt(windSpeed, 1)} m/s → ${fmt(windBearing, 0)}°`} />
      </Section>

      <p className="props__note">
        Recorded in the Meteoritical Bulletin. No mapped strewn field exists, so the heatmap below
        is the model&rsquo;s predicted fall probability.
      </p>
    </>
  );
}

/**
 * The static prior cone (`coneModel`, mirroring `model/synthetic/params.py`),
 * drawn whenever a site has no committed bundle. The cone is a surface of
 * revolution about the local vertical: azimuth α is uniform, and each entry
 * elevation θ gives a rim of radius d = H·cot(θ) at burst altitude H.
 */
function PriorConeMath() {
  return (
    <>
      <p className="props__lead">Prior uncertainty cone</p>

      <Section label="Entry elevation θ (deg)">
        <Row term="mean θ₀" value={`${fmt(CONE_THETA0_DEG, 0)}°`} />
        <Row
          term="range"
          value={`${fmt(CONE_THETA_MIN_DEG, 0)}° – ${fmt(CONE_THETA_MAX_DEG, 0)}°`}
        />
      </Section>

      <Section label="Azimuth α">
        <Row term="prior" value="uniform 0–360°" />
      </Section>

      <Section label="Burst altitude H">
        <Row term="value" value={`${fmt(CONE_BURST_ALTITUDE_KM, 0)} km`} />
      </Section>

      <p className="props__formula">d = H · cot(θ)</p>

      <Section label="Rim radius d at H">
        <Row term="θ_min (widest)" value={fmtKm(coneRimRadiusKm(CONE_THETA_MIN_DEG) * 1000)} />
        <Row term="θ₀ (mean)" value={fmtKm(coneRimRadiusKm(CONE_THETA0_DEG) * 1000)} />
        <Row term="θ_max (narrowest)" value={fmtKm(coneRimRadiusKm(CONE_THETA_MAX_DEG) * 1000)} />
      </Section>

      <p className="props__note">
        Shown until this site&rsquo;s sampled bundle loads; falls back here for sites without one.
      </p>
    </>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="props__section">
      <p className="props__label">{label}</p>
      <dl className="props__rows">{children}</dl>
    </div>
  );
}

function Row({ term, value }: { term: string; value: string }) {
  return (
    <div className="props__row">
      <dt>{term}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function fmt(value: number, digits: number): string {
  return value.toFixed(digits);
}

/** Metres → a compact km / m label (km once it's at least 1 km). */
function fmtKm(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters).toString()} m`;
}

function fmtLat(lat: number): string {
  return `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? "N" : "S"}`;
}

function fmtLng(lng: number): string {
  return `${Math.abs(lng).toFixed(2)}°${lng >= 0 ? "E" : "W"}`;
}
