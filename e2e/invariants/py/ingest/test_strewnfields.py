"""Strewnfield scraper parsers + the name-join onto landings.

The HTML fixtures mirror the shape the Meteoritical Bulletin Database serves:
a listing page whose rows link to ``metbull.php?code=NNNNN``, and a per-meteorite
page with a table of individual stones (latitude/longitude/mass). The scraper's
parsing lives in pure functions so it's testable without a browser or network.
"""

from app.models import Landing
from app.sources.strewnfields import attach_strewnfields, lookup, normalize
from scripts.scrape_strewnfields import parse_listing, parse_stones

# A trimmed strewn-field listing: two result rows linking to meteorite pages.
_LISTING_HTML = """
<html><body>
<table>
  <tr><th>Name</th><th>Year</th></tr>
  <tr><td><a href="metbull.php?code=57165">Chelyabinsk</a></td><td>2013</td></tr>
  <tr><td><a href="metbull.php?sea=&strewn=yes&code=12345">Sikhote-Alin</a></td><td>1947</td></tr>
</table>
</body></html>
"""

# A meteorite page carrying a per-stone table among other unrelated tables.
_STONE_PAGE_HTML = """
<html><body>
<table><tr><th>Class</th><td>LL5</td></tr></table>
<table>
  <tr><th>Stone</th><th>Latitude</th><th>Longitude</th><th>Mass (g)</th></tr>
  <tr><td>1</td><td>54.83</td><td>61.45</td><td>540,000</td></tr>
  <tr><td>2</td><td>54.842</td><td>61.41</td><td>3400</td></tr>
  <tr><td>3</td><td>n/a</td><td>n/a</td><td>—</td></tr>
</table>
</body></html>
"""


def test_parse_listing_extracts_code_and_name():
    rows = parse_listing(_LISTING_HTML)
    assert ("57165", "Chelyabinsk") in rows
    assert ("12345", "Sikhote-Alin") in rows


def test_parse_stones_reads_coordinates_and_mass():
    stones = parse_stones(_STONE_PAGE_HTML)
    # The third row has no usable coordinates and is dropped.
    assert len(stones) == 2
    assert stones[0] == {"lat": 54.83, "lng": 61.45, "mass": 540000.0}
    assert stones[1]["mass"] == 3400.0


def test_normalize_is_case_and_space_insensitive():
    assert normalize("  Sikhote-Alin ") == normalize("sikhote-alin")


def test_attach_joins_snapshot_by_name():
    # Chelyabinsk ships in the committed snapshot; an invented name does not.
    landings = [
        Landing(id="1", name="Chelyabinsk", lat=54.83, lng=61.45),
        Landing(id="2", name="Definitely Not Real", lat=10.0, lng=20.0),
    ]
    attach_strewnfields(landings)

    assert landings[0].has_strewnfield is True
    assert landings[0].strewnfield is not None
    assert len(landings[0].strewnfield.stones) == len(lookup("Chelyabinsk").stones)
    assert landings[1].has_strewnfield is False
    assert landings[1].strewnfield is None
