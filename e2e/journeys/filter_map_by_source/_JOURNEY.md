# Journey: Filter the map by source

> The `_JOURNEY.md` is the human-readable contract for this module. Every journey
> folder owns one. Keep specs named from the user's perspective
> (`filter_landings_and_metbull_by_source.spec.ts`), not the test phase.

## User story & persona

As a **visitor** exploring Paradigm, every meteorite site lives in one searchable
table, and the globe shows both datasets at once: "NASA" plots the NASA meteorite
landings (white spots) and "Met Bull" plots the Meteoritical Bulletin observed
falls (amber spots). I can click a source chip to narrow the table _and_ the globe
to a single dataset — so I can compare the two and declutter the view when I want.

## Journey flow

1. Visitor opens the app at `/?tiles=off` (tiles off so only the markers sit on the
   base globe — deterministic pixels, no STADIA_KEY needed).
2. The app fetches `/api/landings` and `/api/metbull-sites` (each: browser → Bun
   origin → private FastAPI `service`). With no source chip selected, both layers
   draw — white landings and amber metbull falls together.
3. Visitor checks "NASA" → only the white landings remain; the amber spots drop.
4. Visitor switches to "Met Bull" → the white spots drop and the amber ones return.
5. Visitor clears the source filter → both layers come back.

## Test entry points

| Spec                                            | Proves                                                                                                                                                                                         |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `filter_landings_and_metbull_by_source.spec.ts` | The full metbull pipeline is wired (snapshot → service → `/api/metbull-sites` → UI → canvas), and each source chip shows/hides only its own layer (counted by core colour on the live canvas). |

## Fixtures & goldens owned by this journey

- None. The assertion is a live canvas marker count per layer (white vs amber),
  handled in `drivers/sourceFilterPage.ts` via `utils/screenshotPixels.countMarkers`.

## Sad paths (to add later)

- `/api/metbull-sites` is unreachable / 5xx → the table degrades gracefully (no
  amber layer, no crash, landings still render).

## Related invariants (not user scenarios)

- `e2e/invariants/py/test_metbull.py` — the served metbull snapshot is non-trivial,
  globe-placeable, and excludes the held-out strewn-field test set.
