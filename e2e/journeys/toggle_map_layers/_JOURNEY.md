# Journey: Toggle the map layers

> The `_JOURNEY.md` is the human-readable contract for this module. Every journey
> folder owns one. Keep specs named from the user's perspective
> (`toggle_landings_and_metbull_layers.spec.ts`), not the test phase.

## User story & persona

As a **visitor** exploring Paradigm, I can switch marker layers on and off from the
control panel: "Landings" plots the NASA meteorite landings (white spots) and
"Met Bull sites" plots the Meteoritical Bulletin observed falls (amber spots) — so
I can compare the two datasets on the globe and declutter the view when I want.

## Journey flow

1. Visitor opens the app at `/?tiles=off` (tiles off so only the markers sit on the
   base globe — deterministic pixels, no STADIA_KEY needed).
2. The app fetches `/api/landings` and `/api/metbull-sites` (each: browser → Bun
   origin → private FastAPI `service`). Landings draw by default; metbull does not.
3. Visitor checks "Met Bull sites" → the amber spots appear on the globe.
4. Visitor unchecks it → the amber spots vanish; the white landings are untouched.
5. Visitor unchecks "Landings" → the white spots vanish; rechecking restores them.

## Test entry points

| Spec                                          | Proves                                                                                                                                                          |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toggle_landings_and_metbull_layers.spec.ts`  | The full metbull pipeline is wired (snapshot → service → `/api/metbull-sites` → UI → canvas), and each toggle shows/hides only its own layer (counted by core colour on the live canvas). |

## Fixtures & goldens owned by this journey

- None. The assertion is a live canvas marker count per layer (white vs amber),
  handled in `drivers/layerTogglePage.ts` via `utils/screenshotPixels.countMarkers`.

## Sad paths (to add later)

- `/api/metbull-sites` is unreachable / 5xx → the toggle degrades gracefully (no
  amber layer, no crash, landings still render).

## Related invariants (not user scenarios)

- `e2e/invariants/py/test_metbull.py` — the served metbull snapshot is non-trivial,
  globe-placeable, and excludes the held-out strewn-field test set.
