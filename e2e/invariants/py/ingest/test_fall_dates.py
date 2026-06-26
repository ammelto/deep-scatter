"""Met Bulletin fall-date parsers (scripts.scrape_fall_dates).

The parsing is pure so it is tested against small HTML snippets without a browser
or network, mirroring the existing strewnfield scraper tests.
"""

from scripts.scrape_fall_dates import parse_record_date, to_iso_date

_RECORD_HTML = """
<html><body><table>
  <tr><td>Name:</td><td>Chelyabinsk</td></tr>
  <tr><td>Date:</td><td>15 Feb 2013</td></tr>
  <tr><td>Mass:</td><td>100 kg</td></tr>
</table></body></html>
"""


def test_to_iso_full_date():
    assert to_iso_date("15 Feb 2013") == "2013-02-15"


def test_to_iso_year_first_and_us_formats():
    assert to_iso_date("2015 July 30") == "2015-07-30"
    assert to_iso_date("2016 Feb 6") == "2016-02-06"
    assert to_iso_date("March 1, 2009") == "2009-03-01"
    assert to_iso_date("11 March 2023") == "2023-03-11"


def test_to_iso_month_year():
    assert to_iso_date("Feb 2013") == "2013-02"


def test_to_iso_year_only_or_unparseable_is_none():
    assert to_iso_date("2013") is None
    assert to_iso_date("") is None
    assert to_iso_date("sometime in spring") is None


def test_parse_record_date_reads_the_date_field():
    assert parse_record_date(_RECORD_HTML) == "2013-02-15"


def test_parse_record_date_inline_metbull_format():
    # The real record page carries the date inline, with a year-only "Year fell"
    # nearby that must not win over the full "Fell:"/"Date:" date.
    html = (
        "<html><body><p>Observed fall: Yes Year fell: 2013 Country: Russia</p>"
        "<p>County: Chelyabinskaya oblast Date: 15 Feb 2013; 3:22 UT Latitude: 54N</p>"
        "</body></html>"
    )
    assert parse_record_date(html) == "2013-02-15"


def test_parse_record_date_year_first_field():
    # Metbull's "Date:" field is also written year-first with a trailing time; the
    # year-only "Year fell" nearby must not win over it.
    html = (
        "<html><body><p>Year fell: 2012 Country: USA</p>"
        "<p>Date: 2012 Aug 22 06:17 (UTC) Latitude: 40N</p></body></html>"
    )
    assert parse_record_date(html) == "2012-08-22"


def test_parse_record_date_missing_field():
    html = "<html><body><table><tr><td>Name:</td><td>X</td></tr></table></body></html>"
    assert parse_record_date(html) is None
