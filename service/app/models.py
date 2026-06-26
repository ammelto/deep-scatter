"""The shape the frontend consumes: one landing location per meteorite."""

from __future__ import annotations

from pydantic import BaseModel, Field


class StrewnfieldStone(BaseModel):
    """One recovered fragment of a strewn field: where it fell and how heavy it
    was. Scraped from the Meteoritical Bulletin Database, which stores per-stone
    coordinates + masses for the handful of falls that have been mapped."""

    lat: float = Field(description="Latitude in decimal degrees.", ge=-90, le=90)
    lng: float = Field(description="Longitude in decimal degrees.", ge=-180, le=180)
    mass: float | None = Field(default=None, description="Stone mass in grams, if known.")


class Strewnfield(BaseModel):
    """The mapped footprint of a fall: the individual stones recovered across the
    landing ellipse. Only a small set of meteorites have one on record."""

    stones: list[StrewnfieldStone] = Field(description="Recovered fragments.")


class Landing(BaseModel):
    """A single meteorite landing, reduced to what the globe needs to place a
    point. Identity (``id``/``name``) is kept so later passes can join richer
    data onto each location without re-fetching."""

    id: str = Field(description="NASA catalogue id for the meteorite.")
    name: str = Field(description="Meteorite name.")
    lat: float = Field(description="Latitude in decimal degrees.", ge=-90, le=90)
    lng: float = Field(description="Longitude in decimal degrees.", ge=-180, le=180)

    # Lightweight extras that ride along for free from the same record. They are
    # not required to render a point but are useful for styling/tooltips and as
    # join keys for the data we layer on later.
    mass: float | None = Field(default=None, description="Mass in grams, if known.")
    recclass: str | None = Field(default=None, description="Meteorite classification.")
    fall: str | None = Field(default=None, description="'Fell' (observed) or 'Found'.")
    year: int | None = Field(default=None, description="Year of fall/find, if known.")

    # Strewnfield geometry joined on by name from the Meteoritical Bulletin scrape.
    # Absent for almost every landing; ``has_strewnfield`` is the cheap filter key.
    has_strewnfield: bool = Field(
        default=False, description="Whether a mapped strewn field is on record."
    )
    strewnfield: Strewnfield | None = Field(
        default=None, description="The mapped strewn field, if any."
    )


class LandingsResponse(BaseModel):
    """Envelope so the client gets a count alongside the locations."""

    count: int = Field(description="Number of landings in ``landings``.")
    landings: list[Landing]


class MetbullSite(BaseModel):
    """A single Meteoritical Bulletin observed-fall seed site. Re-derived offline
    from the archived metbull record DOMs; the globe renders these as a toggleable
    reference layer alongside the NASA landings (the metbull set keeps the recent,
    precisely-dated falls NASA's older snapshot drops)."""

    name: str = Field(description="Meteorite name.")
    lat: float = Field(description="Latitude in decimal degrees.", ge=-90, le=90)
    lng: float = Field(description="Longitude in decimal degrees.", ge=-180, le=180)
    year: int | None = Field(default=None, description="Year fell, if known.")
    fall_date: str | None = Field(default=None, description="ISO fall date, if known.")
    mass: float | None = Field(default=None, description="Mass in grams, if known.")


class MetbullSitesResponse(BaseModel):
    """Envelope so the client gets a count alongside the metbull sites."""

    count: int = Field(description="Number of sites in ``sites``.")
    sites: list[MetbullSite]


class SiteOrigin(BaseModel):
    """The impact-site coordinate the ENU trajectory frame is anchored at."""

    lat: float = Field(description="Latitude in decimal degrees.", ge=-90, le=90)
    lng: float = Field(description="Longitude in decimal degrees.", ge=-180, le=180)


class FootprintEllipse(BaseModel):
    """Mass-weighted Gaussian footprint of the field's landings, in ENU metres."""

    center_e_m: float
    center_n_m: float
    semi_major_m: float
    semi_minor_m: float
    bearing_deg: float


class SampleField(BaseModel):
    """A representative Tier-2 (resolvable) field for the sanity check (model.md §9/§10):
    the label's azimuth wedge (mean α ± Δ) plus the recovered, mass-sorted scatter that
    should pin it. ``landings`` are kept fragments as ``[E_m, N_m, mass_kg|null]``."""

    alpha_deg: float = Field(description="True entry azimuth (the label y), degrees.")
    theta_deg: float = Field(description="Entry elevation, degrees.")
    wedge_halfwidth_deg: float = Field(description="Azimuth wedge half-width Δ = spread_deg/2.")
    bearing_deg: float = Field(description="Scatter principal axis (from the features X).")
    aspect_ratio: float = Field(description="λ1/λ2 of the scatter covariance.")
    tier: int = Field(description="2 = resolvable; 3 = ambiguous (fallback).")
    n_kept: int = Field(description="Recovered fragment count.")
    landings: list[list[float | None]] = Field(
        description="Kept fragments [E_m, N_m, mass_kg|null]."
    )


class SiteCone(BaseModel):
    """The best-guess entry cone for a NASA site (training.md §1 conditioning input).

    The no-fireball cone: a directional **wedge** centred on the prevailing-wind bearing
    (``center_dir_deg``, the §7 pose proxy) with a wide azimuth half-width
    (``azimuth_spread_deg``), the §2 entry-elevation prior, and a Monte-Carlo footprint
    scale (where the fragments are expected to fall). Precomputed offline per site by
    ``synthetic.export.export_wedges``; the globe draws this when a NASA landing is picked,
    instead of the generic prior cone."""

    center_dir_deg: float = Field(description="Cone axis azimuth (prevailing-wind bearing).")
    azimuth_spread_deg: float = Field(description="Azimuth wedge half-width Δ.")
    theta0_deg: float = Field(description="Mean entry elevation, degrees.")
    theta_min_deg: float = Field(description="Shallowest entry elevation, degrees.")
    theta_max_deg: float = Field(description="Steepest entry elevation, degrees.")
    footprint_semi_major_m: float = Field(description="Expected footprint 1σ major axis, m.")
    footprint_semi_minor_m: float = Field(description="Expected footprint 1σ minor axis, m.")
    footprint_aspect: float = Field(description="Footprint major:minor axis ratio.")
    wind_speed_ms: float = Field(description="Prevailing column wind speed, m/s.")
    mass_total_g: float = Field(description="Reported (or default) total mass, grams.")
    mass_source: str = Field(description="'reported' or 'default' (no NASA mass).")
    confidence_tier: str = Field(description="Cone confidence, e.g. 'prior_azimuth'.")


class Heatmap(BaseModel):
    """The predictor's geolocated strewn-field probability field for a site.

    Produced on demand by the inference-engine Space (``model/inference``): the trained
    net's canonical field, rotated into the site's real centre azimuth (the §7 pose) and
    emitted as ENU-metre cells the globe paints as a heatmap. Near-zero tail cells are
    dropped upstream, so ``cells`` is sparse relative to ``grid * grid``.
    """

    grid: int = Field(description="Canonical lattice resolution (grid x grid).")
    cell_m: float = Field(description="Edge length of one grid cell, metres.")
    cells: list[list[float]] = Field(
        description="Sparse field cells as [e_m, n_m, prob] in the site ENU frame."
    )
    peak: list[float] | None = Field(
        default=None, description="The single highest-probability cell, [e_m, n_m, prob]."
    )


class SiteGeometry(BaseModel):
    """What the globe renders for one selected site: a metbull Tier-2 sample field
    (``sample_field`` + ``ellipse``) or a NASA best-guess entry ``cone`` — never both.

    The predicted ``Heatmap`` is deliberately *not* part of this shape: it comes from a
    slow external inference Space, so it is served by a separate, longer-running endpoint
    (``/api/site-geometry/{name}/heatmap``) and fetched on its own. This response stays
    fast and never blocks the scene on inference."""

    name: str
    origin: SiteOrigin
    atmo_tier: str = Field(description="Atmosphere tier that conditioned the field.")
    wind_enu_ms: list[float] = Field(description="Representative near-surface (E, N) wind, m/s.")
    sample_field: SampleField | None = Field(
        default=None, description="Metbull Tier-2 sample field, when one is on record."
    )
    ellipse: FootprintEllipse | None = Field(
        default=None, description="The sample field's mass-weighted footprint."
    )
    cone: SiteCone | None = Field(
        default=None, description="NASA best-guess entry cone, when no sample field exists."
    )

    # Whether the site has enough total mass to be worth hunting. None when not assessed
    # (sample-field sites carry no single mass total); False drives the 'too small to
    # find' warning in the UI and means the heatmap endpoint will 404.
    recoverable: bool | None = Field(
        default=None, description="Enough mass to be findable; False → show the warning."
    )
