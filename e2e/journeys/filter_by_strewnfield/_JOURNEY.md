# Journey: Filter landings to mapped strewn fields

> The `_JOURNEY.md` is the human-readable contract for this module. Every journey
> folder owns one. Keep specs named from the user's perspective
> (`filter_landings_by_strewnfield.spec.ts`), not the test phase.

## User story & persona

As a **meteorite hunter** exploring Deep Scatter, most NASA landings are single recovered
stones, but a handful are documented _strewn fields_ — falls that scattered fragments
over a mapped area, joined onto the NASA data from the Meteoritical Bulletin scrape
snapshot. I can flip the "Has strewnfield" filter to drop everything but those mapped
falls, so I can focus on the sites actually worth hunting.

## Journey flow

1. Hunter opens the app at `/?tiles=off` (tiles off so only the markers sit on the base
   globe — deterministic pixels, no `STADIA_KEY` needed) and the landings load.
2. The app fetches `/api/landings` (browser → Bun origin → private FastAPI `service`);
   the service has joined the strewn-field snapshot onto the NASA rows, so a subset of
   falls carry a strewn field. The "strewnfield" count badge shows that subset size —
   non-zero, but a small fraction of the total landings.
3. Hunter turns on the "Has strewnfield" filter → all but the mapped strewn-field falls
   drop from the globe, changing a large share of the canvas.

## Test entry points

| Spec                                     | Proves                                                                                                                                                                                                          |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `filter_landings_by_strewnfield.spec.ts` | The whole strewn-field pipeline is wired (snapshot → service join → `/api/landings` → UI → canvas): the strewnfield count is non-zero but below the total, and enabling the filter re-subsets the marker layer. |

## Fixtures & goldens owned by this journey

- None. The end-to-end signal is the live strewnfield count badge plus a canvas
  pixel-diff before/after the filter toggles, handled in
  `drivers/landingInteractionPage.ts` via `utils/screenshotPixels.changedFraction`.

## Sad paths (to add later)

- The strewn-field join yields nothing (empty snapshot) → the filter degrades gracefully
  (no strewnfield count, toggle is a no-op, landings still render).

## Related invariants (not user scenarios)

- `e2e/invariants/py/test_strewnfields.py` — the Meteoritical Bulletin scraper parsers
  and the name-join (`attach_strewnfields`) that surfaces the strewn-field subset onto
  the served landings.
