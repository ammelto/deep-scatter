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
    landings: list[list[float | None]] = Field(description="Kept fragments [E_m, N_m, mass_kg|null].")


class SiteGeometry(BaseModel):
    """The Tier-2 sanity-check bundle the globe renders for one selected site."""

    name: str
    origin: SiteOrigin
    atmo_tier: str = Field(description="Atmosphere tier that conditioned the field.")
    wind_enu_ms: list[float] = Field(description="Representative near-surface (E, N) wind, m/s.")
    sample_field: SampleField
    ellipse: FootprintEllipse
