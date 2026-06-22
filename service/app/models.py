"""The shape the frontend consumes: one landing location per meteorite."""

from __future__ import annotations

from pydantic import BaseModel, Field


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


class LandingsResponse(BaseModel):
    """Envelope so the client gets a count alongside the locations."""

    count: int = Field(description="Number of landings in ``landings``.")
    landings: list[Landing]
