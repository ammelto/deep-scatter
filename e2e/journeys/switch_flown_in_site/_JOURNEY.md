# Journey: Switch between flown-in sites

> The `_JOURNEY.md` is the human-readable contract for this module. Every journey
> folder owns one. Keep specs named from the user's perspective
> (`reselecting_a_nearby_site_skips_the_globe_reset.spec.ts`), not the test phase.

## User story & persona

As a **meteorite hunter** exploring Deep Scatter, when I'm flown into one impact site and then
click a different site, I expect the camera to re-orient before diving into the new site. If the
new site is **nearby**, the camera should only pull back as far as the separation warrants — not
all the way out to the whole globe. If it's **far away**, I still want the full globe reset so I can
re-orient before the next dive. I don't want a disorienting straight cut between two surface views
either way.

## Journey flow

1. Hunter opens the app at `/?tiles=off` (tiles off so the scene is deterministic and no
   `STADIA_KEY` is needed) and the landings load on the globe.
2. Hunter clicks an impact site; the scripted camera scene dives from the globe to that
   site's surface (the entry-cone view) and settles there.
3. While still flown in, the hunter picks a **different** site (its row in the search list,
   the same path as clicking its disc).
4. **Nearby reselect** (e.g. Park Forest → Hamlet, ~90 km): the camera glides straight
   into the new site's cone view — no exit pull-back at all.
5. **Far reselect** (e.g. any visible site → Sikhote-Alin): the scene still runs its full exit
   pull-back to the globe first, then re-enters at the newly picked site.
6. The properties panel names the new site, and the camera is settled in a deep view of it.

## Test entry points

| Spec                                                  | Proves                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reselecting_a_site_resets_through_the_globe.spec.ts` | **Far** reselect while flown in still drives the camera out to the globe and back in (background spike between cone views, new site in the panel). **Nearby** reselect (Park Forest → Hamlet) skips the full globe reset while still changing the view and naming the new site. |

## Fixtures & goldens owned by this journey

- None. The camera is a WebGL surface Playwright can't select through, so the reset is read
  from canvas pixels: `utils/screenshotPixels.backgroundFraction` measures the fraction of
  near-black "space" pixels (the scene clears to `#05060f`), a viewpoint-independent gauge
  of how zoomed-out the camera is — highest at the globe, lower at the oblique entry-cone
  view (which still shows sky around the framed cone). The driver
  (`drivers/landingInteractionPage.reselectSiteTrackingZoomOut`) polls the live canvas
  through the switch and reports the peak background fraction it sees.

## Sad paths (to add later)

- Reselecting the **same** site (clicking the site you're already in) → no jarring
  out-and-back; the scene stays put (the `sameTarget` guard in `flyTo`).
- Closing the scene (×) while a reselect's pull-back is in flight → the scene tears down to
  the globe rather than re-entering the queued site.

## Related invariants (not user scenarios)

- None. This is inherently a rendered-camera property with no in-process equivalent; the
  state machine that drives it (`flyScene.next` → proportional exit → re-enter) lives in
  `src/scene/camera/flyTo.ts`, `src/scene/camera/siteTransition.ts`, and
  `src/ecs/systems/cameraFlySystem.ts` and only manifests as the user-visible camera motion
  this journey asserts.
