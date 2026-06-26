---
name: create-e2e-test
description: Author new tests in this repo's e2e/ suite and pick the right category. Use when adding a user-journey test, deciding between a Playwright journey against the live docker stack and a backend pytest invariant, pinning a contract golden, or writing a *.spec.ts under e2e/journeys or a test_*.py under e2e/invariants/py.
---

# Create E2E Tests

This skill decides **which category** a new test belongs to and how to author it. Picking
the category wrong is the expensive mistake: a backend-parser bug asserted only through a
slow browser journey wastes a docker stack boot on every run, and a user-visible regression
checked only with an in-process pytest will pass while the screen is wrong.

Read `e2e/README.md` for the suite philosophy and `e2e/journeys/<name>/_JOURNEY.md` for the
journey inventory. Read `loop-until-green` for how to _run_ the suite to green.

## The one decision that matters

```
Is the behavior something a user observes in the browser end-to-end
(UI mounts, canvas renders, a full-stack /api round-trip surfaces in the UI)?
├─ YES → Journey spec  (Playwright, live docker prod stack: e2e/journeys/<name>/*.spec.ts)
└─ NO, it's a cross-cutting backend/contract guarantee not tied to one user scenario
        (parser correctness, cache pipeline, serialized shape) → Invariant or golden
        (pytest: e2e/invariants/py/test_*.py, or a fixtures/*.golden.json)
```

Two rules drive this, and they are the whole point of the skill:

- **User-visible, full-stack behavior always requires a journey spec.** If the bug can hide
  between the browser and the backend — the API returns data but the count never surfaces in
  the panel, the canvas never mounts, the proxy isn't wired — you cannot prove it from a
  backend unit test. You must drive the real stack (browser → Bun proxy → FastAPI → upstream)
  through Playwright.
- **Guarantees provable in-process should be backend invariants, not journeys.** They run in
  milliseconds against the FastAPI app over in-memory SQLite + fake S3 — no Docker, no
  browser. Default here for backend logic; only escalate to a journey when the user-visible,
  wired-together behavior is the thing under test.

## Category A — Journey spec (user-observable, live docker stack)

Use when correctness lives in what the **user sees** with the whole stack wired together. A
spec runs against the local docker prod stack (`docker compose --profile prod up --build web`
→ `http://localhost:3000`), which mirrors the Railway topology exactly. A green run is real
prod parity. Trigger terms: "what the user sees", canvas mounts, panel/overlay, the
`/api/...` round-trip surfaces in the UI, control toggles, command flow across the proxy.

Semantic examples that are **journey** tests:

| Question under test                                                          | Why a backend test is not enough                                                              | Reference                                                       |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Does the SPA mount, the R3F canvas render, and the landings count surface?   | The API can return data while the proxy, mount, or UI binding is broken — only the live stack proves it | `journeys/view_globe_and_landings/load_globe_and_render_landings.spec.ts` |
| Does `/api/landings` (through the Bun proxy) return objects in the expected shape? | Asserts the contract the frontend `Landing` type depends on, end-to-end through the real proxy | same file, second test                                          |

Author it under `e2e/journeys/<journey>/<user_action>.spec.ts`:

- Drive the app through a **page-object driver** (`e2e/drivers/`), not raw selectors in the
  spec — e.g. `new GlobePage(page)`. Keep selector/wait knowledge in the driver so specs read
  in product terms and refactors stay local.
- Assert **user-visible outcomes** (`expect(globe.title).toHaveText(...)`,
  `expect(globe.canvas).toBeVisible()`), and capture the full-stack signal by waiting on the
  live response (`globe.waitForLandings()`) before navigating so an early response isn't
  missed.
- Wrap any literal wait in `scaleTimeout(...)` (`e2e/utils/timeouts.ts`) so `E2E_TIMEOUT_SCALE`
  can inflate waits on a cold docker build without editing the spec.
- Name the spec from the user's perspective (`load_globe_and_render_landings.spec.ts`), never
  the test phase (`smoke.spec.ts`).

```ts
const globe = new GlobePage(page)
const landingsCountPromise = globe.waitForLandings() // start listening before navigation
await globe.goto()
await expect(globe.title).toHaveText("Deep Scatter")
await expect(globe.canvas).toBeVisible()
expect(await landingsCountPromise).toBeGreaterThan(0)
await expect(globe.landingsCount).toBeVisible({ timeout: scaleTimeout(15_000) })
```

**Keep journeys honest about cost.** A journey boots (or reuses) the full docker stack and
can wait through a cold build + slow upstream fetch. Assert the user-visible, end-to-end
delta in the journey; prove pure backend logic (parser edge cases, cache behavior) in a fast
in-process invariant instead of re-deriving it through the browser.

## Category B — Backend invariant (cross-cutting guardrail, in-process)

Use when the property is a backend guarantee that protects journeys but isn't itself a user
scenario: parser correctness, the terrain-tile cache pipeline, RPC/contract shapes. Lives in
`e2e/invariants/py/test_*.py`, runs via `uv run --project service pytest` against the FastAPI
app over in-memory SQLite + fake S3 — fast, no Docker, no secrets.

Semantic examples that are **invariant** tests:

| Question under test                                                  | Reference                                          |
| -------------------------------------------------------------------- | -------------------------------------------------- |
| Does the NASA parser keep valid rows and drop null-island / bad rows? | `invariants/py/test_parse.py`                      |
| Does the terrain-tile cache pipeline behave (cache + tiles)?          | `invariants/py/test_cache.py`, `test_tiles.py`     |

Author it as a plain pytest that imports the unit under test directly (e.g.
`from app.sources.nasa import parse_landings`) and asserts against a small fixture in the real
upstream shape. State in the journey's `_JOURNEY.md` under "Related invariants" which journey
property it protects.

## Category C — Golden (stable contract shape)

Use when you need to pin an external or serialized shape so it can't silently drift — the key
set of an API object, a canonical JSON payload. Lives under `e2e/fixtures/*.golden.json`,
asserted with the helper in `e2e/fixtures/goldens.ts`:

```ts
assertGolden("landings_shape.golden.json", canonicalize({ keys: Object.keys(firstLanding) }))
```

`canonicalize` sorts keys recursively for byte-stable diffs. Regenerate **intentionally** with
`E2E_UPDATE_GOLDENS=1` and review the diff before committing — never blind-update to silence a
failure. A golden usually rides inside a journey spec (Category A) or could be checked in an
invariant; it's the assertion style, not a separate file location.

## Authoring workflow

```
- [ ] Classify: user-observable full-stack behavior → A (journey spec).
      Cross-cutting backend/contract guarantee → B (pytest invariant) and/or C (golden).
- [ ] Category A: pick/create e2e/journeys/<journey>/ and write <user_action>.spec.ts.
      Drive through a driver in e2e/drivers/; add one if the page is new. Wrap waits in scaleTimeout.
- [ ] Category B: write e2e/invariants/py/test_<thing>.py importing the unit directly; fixture in real upstream shape.
- [ ] Category C: pin the shape with assertGolden + canonicalize; add the golden under e2e/fixtures/.
- [ ] Name files/tests from the user's perspective, never the test phase.
- [ ] Update the journey's _JOURNEY.md: add the test entry point (what it proves), any fixtures/goldens it owns, and related invariants.
- [ ] Run it: `bun run test:e2e` (journeys; needs Docker + `bunx playwright install --with-deps chromium` once) / `bun run test:py` (invariants). Narrow a journey with `bun run test:e2e -- <file>` or `-g "<title>"`, but re-run the full suite before declaring green.
```

## Running cheat-sheet

- `bun run test:e2e` — Playwright journeys; auto-starts the docker prod stack, waits for
  `:3000`. First run needs `bunx playwright install --with-deps chromium`.
- `E2E_BASE_URL=https://<preview>.up.railway.app bun run test:e2e` — run journeys against a
  deployed origin instead of the local stack (suppresses the local `webServer`).
- `bun run test:py` — backend invariants (FastAPI over in-memory SQLite + fake S3).
- `E2E_TIMEOUT_SCALE=1.5` — inflate waits on a cold docker build / slow NASA fetch.
- `E2E_UPDATE_GOLDENS=1` — rewrite goldens (review the diff).
- Terrain-tile journeys need `STADIA_KEY`; the default landings/globe journeys don't.

## Anti-patterns

- Asserting a _user-visible, full-stack_ outcome (the count surfaces, the canvas mounts, the
  proxy is wired) with only a backend pytest — the API can be right while the UI or proxy is
  wrong. Use a journey spec.
- Booting the docker stack to check pure backend logic (a parser edge case, cache behavior)
  fully provable in-process — slow and flaky for no reason. Use a backend invariant.
- A journey that re-derives parser/cache correctness already proven by an invariant. Keep
  journeys to the user-visible, end-to-end delta.
- Raw selectors and ad-hoc waits inline in a spec. Put selector/wait knowledge in a driver
  under `e2e/drivers/`; keep specs in product terms.
- Blind-updating a golden with `E2E_UPDATE_GOLDENS=1` to silence a diff instead of confirming
  the contract change is intended.
- Editing existing tests, suppressing lint, or loosening config to make a check pass — that's
  a `loop-until-green` hard gate; get explicit user approval first (governance / reward-hacking
  guard).
```
