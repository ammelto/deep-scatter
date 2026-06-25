import { useAtomValue } from "jotai";
import { flySceneAtom, siteGeometryAtom } from "../state/atoms";
import type { SiteGeometry } from "../api/siteGeometry";
import {
  CONE_BURST_ALTITUDE_KM,
  CONE_THETA0_DEG,
  CONE_THETA_MAX_DEG,
  CONE_THETA_MIN_DEG,
  coneRimRadiusKm,
} from "../scene/coneModel";

/**
 * The numbers behind whatever the user just flew into, shown as a properties panel
 * for the active scene. It mirrors what the globe draws: when the service has a
 * per-site Tier-2 sample field, its label wedge + scatter axis + footprint are on
 * screen (`TierTwoField`), so we show those — including the azimuth/axis alignment,
 * the headline sanity-check number; otherwise the static prior cone is drawn
 * (`UncertaintyCone`) and we show its priors and the rim-radius formula.
 *
 * The drawn-vs-shown split keys off the same `siteGeometryAtom` the renderer uses,
 * so the panel never describes a shape that isn't visible. Plain HTML overlay, like
 * `ControlsPanel` / `SceneStepper`.
 */
export function PropertiesPanel() {
  const scene = useAtomValue(flySceneAtom);
  const bundle = useAtomValue(siteGeometryAtom);

  if (!scene) return null;

  const title = scene.siteName ?? "Impact site";
  const { lat, lng } = scene.target;

  return (
    <div className="props" data-testid="properties-panel">
      <h2 className="props__title">{title}</h2>
      <p className="props__coords">
        {fmtLat(lat)} · {fmtLng(lng)}
      </p>
      {bundle ? <BundleMath bundle={bundle} /> : <PriorConeMath />}
    </div>
  );
}

/**
 * The representative Tier-2 sample field the service drew for this site
 * (model.md §9/§10): the label azimuth wedge, the recovered scatter's axis, and the
 * alignment between them — the sanity check. These are the numbers the drawn field
 * (`TierTwoField`) was built from.
 */
function BundleMath({ bundle }: { bundle: SiteGeometry }) {
  const { sample_field: field, ellipse } = bundle;
  const [windE, windN] = bundle.wind_enu_ms;
  const windSpeed = Math.hypot(windE, windN);
  // Bearing the wind blows toward, clockwise from north (ENU east/north order).
  const windBearing = ((Math.atan2(windE, windN) * 180) / Math.PI + 360) % 360;

  return (
    <>
      <p className="props__lead">
        Tier-{field.tier} sample field {field.tier === 2 ? "(resolvable)" : "(ambiguous)"}
      </p>

      <Section label="Resolvability">
        <Row term="aspect λ₁/λ₂" value={fmt(field.aspect_ratio, 0)} />
        <Row term="stones kept" value={field.n_kept.toString()} />
      </Section>

      <Section label="Footprint (2σ) · wind">
        <Row
          term="major × minor"
          value={`${fmtKm(ellipse.semi_major_m * 2)} × ${fmtKm(ellipse.semi_minor_m * 2)}`}
        />
        <Row term="wind" value={`${fmt(windSpeed, 1)} m/s → ${fmt(windBearing, 0)}°`} />
      </Section>

      <p className="props__note">
        Sanity check: the label wedge (α ± Δ) should align with the scatter axis, stones grading
        heavy down-range.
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
