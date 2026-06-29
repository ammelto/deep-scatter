"""Call the strewn-field inference engine (the Hugging Face Gradio Space).

Inference — the torch field predictor — is hosted *off* this service so the web
container stays torch-free (``model/inference``). This module is the thin client: it
hands a site name to the Space's ``/predict_site`` endpoint and maps the response onto a
:class:`~app.models.Heatmap`.

Everything here degrades to ``None`` rather than raising: if the Space URL is unset,
the Space is down, cold-starting past the timeout, or returns an unfamiliar shape, the
site-geometry route just serves its bundle without a heatmap. The optional overlay must
never take the page down.

``gradio_client`` is synchronous, so each call runs in a worker thread (bounded by
``inference_timeout_seconds``) to keep the event loop free. Two caches matter, and the
distinction is the whole point: the connected ``Client`` is reused across calls (building
one does a full handshake with the Space — far too slow to repeat per request), and only
*successful* lookups are memoised per ``(name, mass_g, lat, lng)`` — the full argument
tuple forwarded to ``/predict_site`` (for sites without a parquet cone, mass and pose
change the synthesized cone and therefore the field). Transport failures are **never**
cached, so a single cold-start hiccup can't permanently poison a site — the next request
retries.
"""

from __future__ import annotations

import logging
import threading

from anyio import fail_after, to_thread

from app.config import settings
from app.models import Heatmap

logger = logging.getLogger(__name__)

# The connected Gradio client, built once and reused (a fresh one re-handshakes the
# Space on every call). Reset to None on any error so the next call rebuilds it.
_client_lock = threading.Lock()
_client = None

# Memo of resolved payloads keyed by the full inference inputs — well-formed outcomes
# only (a found heatmap or an honest ``found: false`` miss). Name alone is not enough:
# 'Found' sites without a parquet cone synthesize their cone from mass + pose. Transport
# failures and odd/partial payloads stay out, so one bad response can't poison a site.
_result_cache: dict[tuple[str, float, float, float], dict] = {}

# One-shot guard so an unconfigured Space logs once, not per request.
_warned_no_url = False


def _cache_key(name: str, mass_g: float, lat: float, lng: float) -> tuple[str, float, float, float]:
    """Stable cache key for one inference call — all four args forwarded to the Space."""

    return (name, round(mass_g, 3), round(lat, 6), round(lng, 6))


def _is_cacheable(result: dict) -> bool:
    """Whether a payload is a deterministic outcome worth memoising.

    A real heatmap (``found`` with a non-empty ``cells`` list) or an honest miss
    (``found is False``). Anything else — a partial/error/cold-start payload — is treated
    as transient: not cached, so the next request retries instead of being stuck."""

    if result.get("found") is False:
        return True
    return (
        result.get("found") is True
        and isinstance(result.get("cells"), list)
        and bool(result.get("cells"))
    )


def _get_client():
    """Return the shared connected client, building it once under a lock."""

    global _client
    if _client is None:
        # Imported lazily so the dependency's import cost is only paid when a Space is
        # actually configured.
        from gradio_client import Client

        with _client_lock:
            if _client is None:
                _client = Client(settings.inference_url, verbose=False)
    return _client


def _predict_blocking(name: str, mass_g: float, lat: float, lng: float) -> dict | None:
    """Hit the Space's ``/predict_site`` endpoint for ``name``.

    ``mass_g``/``lat``/``lng`` let the engine synthesize a wide cone for a 'Found' site
    with no parquet cone (ignored for known observed falls). Returns the parsed payload
    (memoised by the full input tuple on success), or ``None`` on any transport/shape
    error — **without** caching the failure, and dropping the shared client so a broken
    connection is rebuilt next time.
    """

    key = _cache_key(name, mass_g, lat, lng)
    cached = _result_cache.get(key)
    if cached is not None:
        return cached

    global _client
    try:
        result = _get_client().predict(name, mass_g, lat, lng, api_name="/predict_site")
    except Exception as exc:  # noqa: BLE001 — any client/transport error → no heatmap
        logger.warning("inference engine call failed for %r: %s", name, exc)
        _client = None  # force a fresh handshake on the next attempt
        return None

    if not isinstance(result, dict):
        logger.warning("inference engine returned a non-dict payload for %r", name)
        return None

    if _is_cacheable(result):
        _result_cache[key] = result
    else:
        # A partial/odd payload (e.g. a cold-start blip): don't memoise it, so we retry.
        logger.warning(
            "inference engine returned an unexpected payload for %r (not caching): keys=%s",
            name,
            sorted(result),
        )
    return result


async def fetch_heatmap(
    name: str, mass_g: float = 0.0, lat: float = 0.0, lng: float = 0.0
) -> Heatmap | None:
    """Predicted heatmap for one site, or None when inference is unavailable/absent.

    ``mass_g``/``lat``/``lng`` are forwarded so the engine can synthesize a wide cone for a
    'Found' site that has no parquet cone (known observed falls ignore them). None covers
    every non-result: no configured Space, a transport/timeout error, a name the engine
    can't predict (``found: false``), or a malformed cell list. The caller treats all of
    these the same — render the bundle without an overlay.
    """

    if not settings.inference_url:
        global _warned_no_url
        if not _warned_no_url:
            logger.warning(
                "DEEP_SCATTER_INFERENCE_URL is not set — serving no heatmaps (geometry still works)"
            )
            _warned_no_url = True
        return None

    try:
        with fail_after(settings.inference_timeout_seconds):
            # abandon_on_cancel: let the timeout return control even if the (daemonised)
            # worker thread is still blocked on a slow Space, rather than waiting it out.
            result = await to_thread.run_sync(
                _predict_blocking, name, mass_g, lat, lng, abandon_on_cancel=True
            )
    except TimeoutError:
        logger.warning("inference engine call for %r timed out", name)
        return None

    if not result or not result.get("found"):
        return None

    cells = result.get("cells")
    if not isinstance(cells, list) or not cells:
        return None

    try:
        return Heatmap(
            grid=int(result["grid"]),
            cell_m=float(result["cell_m"]),
            cells=cells,
            peak=_peak_cell(result.get("peak")),
        )
    except (KeyError, TypeError, ValueError) as exc:
        logger.warning("inference engine heatmap for %r had a bad shape: %s", name, exc)
        return None


def _peak_cell(peak: object) -> list[float] | None:
    """Normalise the engine's ``{e_m, n_m, prob}`` peak to a bare ``[e, n, p]`` cell."""

    if not isinstance(peak, dict):
        return None
    return [float(peak["e_m"]), float(peak["n_m"]), float(peak["prob"])]
