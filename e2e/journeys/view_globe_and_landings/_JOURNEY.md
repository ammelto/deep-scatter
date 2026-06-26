# Journey: View the globe and meteorite landings

> The `_JOURNEY.md` is the human-readable contract for this module. Every journey
> folder owns one. Keep specs named from the user's perspective
> (`load_globe_and_render_landings.spec.ts`), not the test phase (`smoke.spec.ts`).

## User story & persona

As a **visitor** opening Deep Scatter, I land on a full-screen 3D globe with a control
panel, and the app loads NASA meteorite-landing data and offers to plot it on the
globe — so I can explore where meteorites have fallen.

## Journey flow

1. Visitor opens the app at `/`.
2. The React UI overlay mounts (control panel with title + toggles).
3. The R3F `<canvas>` mounts and renders the globe.
4. The app fetches `/api/landings`; the browser hits the Bun origin, which proxies
   to the private FastAPI `service`, which fetches + parses the NASA dataset.
5. The landings count appears next to the "Landings" toggle.

## Test entry points

| Spec                                     | Proves                                                                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `load_globe_and_render_landings.spec.ts` | The full stack is wired: SPA mounts, canvas renders, and the live `/api/landings` round-trip returns landings that surface in the UI. |

## Fixtures & goldens owned by this journey

- `e2e/fixtures/landings_shape.golden.json` — the canonical key set of a `Landing`
  object, asserted against the live API response so the contract can't silently drift.

## Sad paths (to add later)

- `/api/landings` is unreachable / 5xx → the UI degrades gracefully (no count, no crash).
- Upstream NASA fetch is slow → loading state, no hang.

## Related invariants (not user scenarios)

- `e2e/invariants/py/test_parse.py` — the NASA parser drops bad/null-island rows.
- `e2e/invariants/py/test_cache.py`, `test_tiles.py` — the dark-basemap tile cache pipeline.
