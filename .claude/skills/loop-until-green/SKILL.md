---
name: loop-until-green
description: Drive an autonomous repair loop that runs the full static suite (ESLint, Prettier, TypeScript, ruff) and the e2e + backend tests, then fixes the underlying product code until everything is green — without modifying tests or suppressing lint. Use when asked to "loop until green", get the repo passing, make lint + tests green end-to-end, or self-heal failures before a PR.
---

# Loop Until Green

Enter a repair loop that drives the codebase to a fully green state: **0 ESLint
errors/warnings**, a clean Prettier + TypeScript pass, clean ruff, and the **e2e and
backend suites passing**. Each iteration runs the checks, diagnoses the top failure,
fixes the _root cause in product code_, and re-runs — repeating until everything passes
or you hit a hard gate.

## The Prime Directive: never cheat the loop

A green result obtained by weakening what's being measured is a **failed task**. The loop
measures the product, not the tests or the linter.

**Hard gates — STOP and ask the user before doing ANY of these:**

- 🔴 Editing, deleting, skipping, loosening, or re-baselining a **test** — anything under
  `e2e/` (`*.spec.ts`, `e2e/invariants/py/**`, `e2e/fixtures/**` goldens, `_JOURNEY.md`).
- 🔴 Adding or broadening an **`eslint-disable*`** directive, or otherwise suppressing a
  lint warning (or a `# noqa` / `# type: ignore` on the Python side).
- 🔴 Casting to `any` / `as unknown` / `as never`, deleting a type annotation, or widening
  a type to dodge a `no-unsafe-*` rule.
- 🔴 Relaxing config (`eslint.config.mjs`, `tsconfig*.json`, `e2e/tsconfig.json`,
  `e2e/playwright.config.ts`, `.prettierrc`, `service/pyproject.toml` ruff/pytest config,
  rule severities) to make a check pass.

There ARE legitimate cases for each (a genuinely wrong test, a rule that's truly wrong for
one line, a real boundary needing a justified suppression) — but they are **rare and
require manual validation**. When you believe you've hit one, pause the loop and ask
(see the last section).

Everything else — fixing product code, refactoring to satisfy a rule's intent, wiring up
unused values, adding precise types at a boundary — is fair game and is the whole point.

## The Loop

```
Loop state:
- [ ] Iteration N: run checks
- [ ] Triage: pick the highest-leverage failure
- [ ] Fix root cause in product code (no test/lint edits)
- [ ] Re-run the affected check, then the full gate
- [ ] Exit when static + e2e + backend are all green
```

### Step 1 — Static checks to completion (root-cause fixes)

Everything static — ESLint, Prettier, TypeScript (app + e2e), ruff — runs through the
**one** orchestrator:

```bash
node tools/ci/lint-inventory.mjs --report     # read-only survey
node tools/ci/lint-inventory.mjs --fix        # auto-fix mechanical cases, then re-survey
node tools/ci/lint-inventory.mjs --enforce    # the gate — must exit 0
```

Drive `--enforce` to a clean exit before advancing — static problems often mask or cause
test failures. Note: this repo enables `strictTypeChecked`, so a fresh checkout may carry
a type-safety backlog in `src/`; clear it by fixing the code, not by loosening rules.

### Step 2 — Run the tests

```bash
# Backend invariants (fast; no Docker, no secrets) — start here for tight feedback.
bun run test:py

# End-to-end journeys against the live docker prod stack (auto-starts on :3000).
bun run test:e2e
```

Requirements for `test:e2e`: Docker running, and `bunx playwright install --with-deps
chromium` done once. Terrain-tile journeys need `STADIA_KEY`; the default journeys don't.
While iterating on one failure, narrow with `bun run test:e2e -- <file>` or `-g "<title>"`,
but re-run the **full** suite before declaring green.

### Step 3 — Triage and fix one thing at a time

Pick the failure with the most leverage (often a shared helper or type that fans out) and
fix its **root cause in product code**:

1. Read the failing assertion and the code under test. The test is the spec.
2. Form a hypothesis about the product defect.
3. Make the minimal correct change to product code.
4. Re-run the affected check/spec, then continue the loop.

If a test seems wrong, that's a hard gate — do not "fix" it; see the last section.

### Step 4 — Exit criteria

Declare green only when **all** pass in a final clean run:

- `node tools/ci/lint-inventory.mjs --enforce` → exit 0 (ESLint, Prettier, tsc, ruff)
- `bun run test:py` → pass
- `bun run test:e2e` → pass
- No new escape hatches introduced:

```bash
git diff | grep -nE "eslint-disable|as any| as unknown| as never|# noqa|# type: ignore" \
  || echo "no escape hatches added"
git status --porcelain -- e2e/   # expect: no unexpected test edits
```

## Loop-control rules

- **One change per cycle.** Fix, re-run, observe. Don't batch unrelated fixes.
- **No oscillation.** If a fix makes a different check fail, reconcile both — don't bounce
  a symptom between files.
- **Detect non-progress.** If the same failure persists after ~3 distinct attempts, stop
  and surface the blocker with what you tried and why each attempt failed.
- **Watch for flakiness** (especially e2e against a cold docker stack or the upstream NASA
  fetch). Use `E2E_TIMEOUT_SCALE` to widen waits rather than editing specs. A test that
  passes on bare re-run is a flake signal to report, not a green.
- **Never** commit as part of the loop unless the user asks.

## When you think you must touch a test or suppress lint

Do **not** proceed unilaterally:

1. Stop the loop.
2. Present concisely: the exact test/rule and `file:line`; why the **product code is
   correct** and the test/rule is wrong (with evidence); the precise change you propose
   (the exact test edit, or `// eslint-disable-next-line <rule> -- <concrete reason>`).
3. Get explicit user approval before making that one change.
4. After approval, make only that change, then resume the loop.

This gate exists to prevent reward-hacking: the cheapest way to turn a check green is to
weaken it, so that path is closed unless a human signs off.
