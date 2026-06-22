import { readFileSync, writeFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { fixturePath } from "../utils/paths";

/**
 * Minimal golden-file helper, modeled on oracle's golden pattern. A golden pins
 * a canonical JSON shape so replay-style assertions stay byte-stable. Regenerate
 * intentionally with `E2E_UPDATE_GOLDENS=1` (review the diff before committing).
 *
 *   assertGolden("landings_shape.golden.json", canonicalize(actual));
 */

/** Deterministic JSON: object keys sorted recursively, stable stringify. */
export function canonicalize(value: unknown): string {
  return JSON.stringify(sortKeys(value), null, 2) + "\n";
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

/**
 * Compare `canonicalJson` (use {@link canonicalize}) against the named golden
 * under `e2e/fixtures/`. Rewrites the golden instead of asserting when
 * E2E_UPDATE_GOLDENS=1 is set.
 */
export function assertGolden(name: string, canonicalJson: string): void {
  const path = fixturePath(name);
  if (process.env.E2E_UPDATE_GOLDENS) {
    writeFileSync(path, canonicalJson);
    return;
  }
  const expected = readFileSync(path, "utf8");
  expect(canonicalJson).toBe(expected);
}
