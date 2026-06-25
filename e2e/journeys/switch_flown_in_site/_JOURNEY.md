# Journey: Switch between flown-in sites

> The `_JOURNEY.md` is the human-readable contract for this module. Every journey
> folder owns one. Keep specs named from the user's perspective
> (`reselecting_a_site_resets_through_the_globe.spec.ts`), not the test phase.

## User story & persona

As a **meteorite hunter** exploring Paradigm, when I'm flown into one impact site and then
click a different site, I expect the camera to zoom back out to the globe — resetting the
fly-in — and then zoom into the newly selected site. I don't want it to cut straight across
between two surface views: the pull-back to the globe re-orients me before the next dive in,
so switching sites feels like a deliberate new approach rather than a disorienting jump.

## Journey flow

1. Hunter opens the app at `/?tiles=off` (tiles off so the scene is deterministic and no
   `STADIA_KEY` is needed) and the landings load on the globe.
2. Hunter clicks an impact site; the scripted camera scene dives from the globe to that
   site's surface (the entry-cone view) and settles there.
3. While still flown in, the hunter picks a **different** site (its row in the search list,
   the same path as clicking its disc).
4. The scene runs its exit pull-back first: the camera rises all the way back out to the
   whole globe (the fly-in is reset), and only then re-enters — diving into the newly picked
   site's scene.
5. The properties panel now names the new site, and the camera is settled in a deep view of
   it.

## Test entry points

| Spec                                                  | Proves                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reselecting_a_site_resets_through_the_globe.spec.ts` | Flying into one site then picking another mid-scene drives the camera **out to the globe and back in**, not straight across: a dark-space (background) spike appears between the two deep surface views (the camera passes through the whole-globe view), then the camera re-enters a deep view of the new site and the properties panel names the picked site. |

## Fixtures & goldens owned by this journey

- None. The camera is a WebGL surface Playwright can't select through, so the reset is read
  from canvas pixels: `utils/screenshotPixels.backgroundFraction` measures the fraction of
  near-black "space" pixels (the scene clears to `#05060f`), a viewpoint-independent gauge
  of how zoomed-out the camera is — high at the globe, ≈0 at a deep surface view. The driver
  (`drivers/landingInteractionPage.reselectSiteTrackingZoomOut`) polls the live canvas
  through the switch and reports the peak background fraction it sees.

## Sad paths (to add later)

- Reselecting the **same** site (clicking the site you're already in) → no jarring
  out-and-back; the scene stays put (the `sameTarget` guard in `flyTo`).
- Closing the scene (×) while a reselect's pull-back is in flight → the scene tears down to
  the globe rather than re-entering the queued site.

## Related invariants (not user scenarios)

- None. This is inherently a rendered-camera property with no in-process equivalent; the
  state machine that drives it (`flyScene.next` → exit → re-enter) lives in
  `src/scene/flyTo.ts` and `src/ecs/systems/cameraFlySystem.ts` and only manifests as the
  user-visible camera motion this journey asserts.
