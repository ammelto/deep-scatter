"""Parser unit tests against a tiny fixture in the real Socrata shape."""

from app.sources.nasa import parse_landings

# Columns mirror the real export: meta_data columns first, then the named ones.
_META = {
    "view": {
        "columns": [
            {"fieldName": ":sid"},
            {"fieldName": "name"},
            {"fieldName": "id"},
            {"fieldName": "mass"},
            {"fieldName": "recclass"},
            {"fieldName": "fall"},
            {"fieldName": "year"},
            {"fieldName": "reclat"},
            {"fieldName": "reclong"},
        ]
    }
}


def _payload(rows):
    return {"meta": _META, "data": rows}


def test_parses_valid_row():
    payload = _payload(
        [["row-x", "Aachen", "1", "21", "L5", "Fell", "1880-01-01T00:00:00", "50.775", "6.08333"]]
    )
    landings = parse_landings(payload)
    assert len(landings) == 1
    landing = landings[0]
    assert landing.id == "1"
    assert landing.name == "Aachen"
    assert landing.lat == 50.775
    assert landing.lng == 6.08333
    assert landing.mass == 21.0
    assert landing.year == 1880


def test_drops_missing_and_null_island_coordinates():
    payload = _payload(
        [
            ["row-a", "NoCoords", "2", None, None, "Found", None, None, None],
            ["row-b", "NullIsland", "3", None, None, "Found", None, "0.0", "0.0"],
            ["row-c", "Good", "4", None, None, "Found", None, "10.0", "20.0"],
        ]
    )
    landings = parse_landings(payload)
    assert [l.name for l in landings] == ["Good"]
