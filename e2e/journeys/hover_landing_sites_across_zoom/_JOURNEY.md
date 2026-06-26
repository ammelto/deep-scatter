# Journey: Hover and click landing sites across zoom levels

> The `_JOURNEY.md` is the human-readable contract for this module. Specs are
> named from the visitor's perspective, not the test phase.

## User story & persona

As a **visitor** exploring Deep Scatter, I move the cursor over meteorite-landing
discs to read which site I'm pointing at, and I click a site to fly in close — at
every zoom level from orbit down to the surface. The site indicator should mark
the spot under my cursor: pointing somewhere should only ever select a landing I
can actually see there.

## Journey flow

1. Visitor opens the app; the globe and landings render (see the
   `view_globe_and_landings` journey for that contract).
2. Visitor hovers near a disc on the still globe. The app raycasts the
   landings layer; on a hit it writes the landing plus the cursor position
   (`clientX/clientY`) into `hoveredLandingAtom`, and the tooltip + highlight mark
   the site.
3. Visitor zooms (mouse wheel) and repeats hovering at orbit and mid views.
4. Visitor clicks a disc; the scripted camera scene (`cameraFlySystem`, driven by
   `flySceneAtom`) flies in to the impact point — its first "cone" phase frames the
   uncertainty cone obliquely, the site at screen centre at the deepest zoom — and
   the `SceneStepper` appears.

## The bug this journey recreates

In `LandingPoints.tsx` each disc's **drawn** size is a shader uniform (`uScale`)
that shrinks with the camera's altitude — a pinpoint once you're near the ground.
But the **pickable** geometry is the unit `CircleGeometry` placed by an instance
matrix built with `unitScale` (1,1,1); the raycaster never sees `uScale`. So the
hit-test radius is fixed at ~1 world unit while the visible marker keeps shrinking.

Zoomed out the two roughly match (≈ a couple of px), so pointing off a marker
selects nothing. Flown in to the surface, the pick disc projects to hundreds of
px while the marker is sub-pixel, so the cursor can be far from the visible marker
and still select the site — the **hover position and the site indicator's screen
position desync, and the drift grows as you zoom in.**

## Test entry points

| Spec                                                                                                           | Proves                                                                                                                                                                                                           |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hover_site_indicator_tracks_cursor.spec.ts` → "the site indicator stays under the cursor at every zoom level" | Hovering clear of a visible marker selects no site. Passes at default/mid zoom (pick ≈ marker); **EXPECTED TO FAIL flown in** — the centred site is still selected from 45px off, recreating the zoom-in desync. |
| `hover_site_indicator_tracks_cursor.spec.ts` → "clicking a landing flies the camera in to frame the site"      | Clicking a marker flies the camera in to the surface (most of the canvas changes) — the click + deepest-zoom path.                                                                                               |

### How it drives the live canvas

There is **no scene/test bridge** — the spec exercises the real WebGL canvas.
`LandingInteractionPage` (`e2e/drivers/landingInteractionPage.ts`):

- Stills the scene for deterministic pixels: the globe no longer auto-rotates, and
  it loads with `?tiles=off` to drop the satellite tiles (the only way to disable
  them — there is no UI toggle), which also keeps the journey secret-free, no
  `STADIA_KEY`.
- **Default/mid zoom:** finds landing markers by clustering their **white dot +
  black border** in a canvas screenshot (`screenshotPixels`), rejecting stars
  (dark surroundings) and snow/ice (bright surroundings, no black ring). It picks a
  marker plus a probe point ~26px off it in clear space and hovers there: a
  correctly-sized pick region selects nothing, so this passes.
- **Surface (flown in):** reaches the deepest zoom via the real **click → fly-in**
  (wheel zoom alone dives toward screen-centre, often open ocean; a click recentres
  on the site). The "cone" phase frames the site at screen centre, so the deep
  measurement is **detection-free** — it confirms the centred site is hoverable,
  then hovers 45px off centre. The bug selects it anyway; the indicator (centre) is
  45px from the cursor. Detection-free here so the `SceneStepper` overlay and dark
  deep-zoom terrain can't fool it.
- Retries the fly-in across nearest markers until the canvas actually dives (a
  missed click leaves the frame unchanged), so the deep level is never measured at
  the wrong zoom.
- Screenshots with `page.screenshot({ clip })` (not `locator.screenshot`, which
  stalls waiting for the continuously-rendering canvas to be "stable") and
  converts decoded-pixel coords to page CSS pixels via the canvas bounding box.
- Allows a long tooltip window: a hover on the 32k-instance scene takes several
  seconds to raycast + re-render before the tooltip appears.

## Fixtures & goldens owned by this journey

- None. The desync is asserted numerically against the live render, not pinned to
  a golden.

## Sad paths

- **A site is selectable with the cursor off its visible marker, worsening as you
  zoom in** (the bug this journey recreates). Asserted: drift ≤ `MAX_DRIFT_PX` at
  every zoom level.
- No landing visible at a zoom level → the driver throws loudly rather than
  silently passing.

## Related invariants (not user scenarios)

- `e2e/invariants/py/test_parse.py` — the lat/lng the markers are placed from come
  from the parsed NASA rows; this guards that upstream shape.
