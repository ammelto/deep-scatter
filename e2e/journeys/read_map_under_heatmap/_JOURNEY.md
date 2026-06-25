# Journey: Read the map under the heatmap

> The `_JOURNEY.md` is the human-readable contract for this module. Every journey
> folder owns one. Keep specs named from the user's perspective
> (`streets_stay_legible_under_heatmap.spec.ts`), not the test phase.

## User story & persona

As a **visitor** studying a site's predicted strewn field, I want to see the streets and
points of interest on the map beneath the heatmap — so I can orient the predicted fall area
against real ground I can navigate. The overlay must therefore sit at a low enough opacity
that the basemap stays legible in the field (heatmap) view.

## Journey flow

1. Visitor opens the app with satellite tiles **on** (the real basemap; needs `STADIA_KEY`).
2. Visitor flies into an observed fall (e.g. Allende) — Step 1 frames the cone, and the
   predicted heatmap loads.
3. Visitor presses Next → the camera rises to the top-down **field** view and zooms in to
   street level; the dark street/POI basemap streams in (browser → Bun proxy → FastAPI →
   Stadia → back).
4. The heatmap is painted over the streets at low opacity, so the visitor can still read the
   road network and labels under the predicted fall probability.

## Test entry points

| Spec                                         | Proves                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `streets_stay_legible_under_heatmap.spec.ts` | In the live field view, street-level basemap tiles reach the canvas (full-stack tile round-trip) while the heatmap is shown, and a WCAG-luminance profile of the composited map confirms the overlay is translucent enough to read the map: most of the (dark) basemap still shows through and the scene keeps real luminance variation, not a flat wash. An overlay cranked toward opaque collapses both and fails. |

## Fixtures & goldens owned by this journey

- None. Legibility is measured from a canvas screenshot with `utils/a11yContrast.ts`, which
  applies the **WCAG 2.x contrast standard** (relative luminance → contrast ratio) to the
  rendered map. DOM a11y tools (axe) can't be used here: the streets and the heatmap are
  WebGL canvas pixels, not accessible DOM nodes, so WCAG-on-the-canvas is the correct
  instrument.

## Sad paths (to add later)

- Overlay opacity regressed too high → the contrast ratio / dark-fraction drops below
  threshold and this fails (the regression guard this journey exists for).
- Tiles unavailable (no `STADIA_KEY`, or Stadia 5xx) → currently skipped; could assert a
  graceful no-basemap fallback instead.

## Related invariants (not user scenarios)

- None. This is inherently a rendered-pixel + live-tile property; there is no in-process
  equivalent. The heatmap data path itself is covered by
  `e2e/invariants/py/test_site_geometry_route.py` and the
  `see_predicted_strewnfield_heatmap` journey.
