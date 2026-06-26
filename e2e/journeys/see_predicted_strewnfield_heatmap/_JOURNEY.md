# Journey: See the predicted strewn-field heatmap

> The `_JOURNEY.md` is the human-readable contract for this module. Every journey
> folder owns one. Keep specs named from the user's perspective
> (`click_site_shows_strewnfield_heatmap.spec.ts`), not the test phase.

## User story & persona

As a **meteorite hunter** exploring Deep Scatter, when I click an impact site I want to see a
heatmap of where fragments are most likely to have fallen — the probability over ground
areas that the trained field-predictor produces — so I know where to search. For a site
with too little recovered mass to be worth hunting, I instead see a clear warning rather
than a misleading heatmap.

## Journey flow

1. Hunter opens the app at `/?tiles=off` (tiles off so the scene is deterministic and no
   `STADIA_KEY` is needed) and the landings load.
2. Hunter searches for a hunt-worthy fall (e.g. Sikhote-Alin) and clicks its row — the
   same fly-in path as clicking its disc on the globe.
3. The app starts a scene for the site and fetches `/api/site-geometry/{name}`
   (browser → Bun origin → private FastAPI `service` → the inference Space → back).
4. The response carries the predicted `heatmap` (a probability field localised around the
   site); the globe paints it flat on the tiles and the properties panel names the site.
5. The hunter repeats for a few sites; each shows a populated, peaked heatmap and no
   "too small to recover" warning.

## Test entry points

| Spec                                                | Proves                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `click_site_shows_strewnfield_heatmap.spec.ts`      | Picking a recoverable site (across several examples) drives the full chain — pick → scene → `/api/site-geometry` → FastAPI → inference Space → back → UI — and returns a valid, peaked fall-probability heatmap; the properties panel names the site, the recovery warning stays hidden, and the canvas re-renders around the site.          |
| `loading_overlay_animates_while_predicting.spec.ts` | The overlay doubles as its own loading indicator: while the field hasn't settled (with the basemap-patch tiles held back so it can't), the predicting overlay's procedural "heat blob" shader keeps animating in the field view — the live canvas keeps changing once the camera has settled — instead of freezing partway through the load. |

## Fixtures & goldens owned by this journey

- None. The end-to-end heatmap signal is the live `/api/site-geometry/{name}` payload
  (`drivers/globePage.waitForSiteGeometry`), since the rendered overlay is a WebGL mesh
  Playwright can't select through; the UI response is confirmed via the properties panel
  and a canvas re-render (`utils/screenshotPixels.changedFraction`).

## Sad paths (to add later)

- A below-threshold site (low recovered mass) → no heatmap, and the
  `recoverability-warning` shows "too small to recover" in the properties panel.
- The inference Space is unreachable / 5xx → the bundle still serves (cone only, no
  heatmap) and the scene renders without crashing.

## Related invariants (not user scenarios)

- `e2e/invariants/py/test_site_geometry_route.py` — the route computes the recovery
  verdict service-side and attaches the heatmap only for recoverable cone sites, skipping
  the inference call below threshold and degrading gracefully when it's unavailable.
