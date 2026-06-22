import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

/**
 * Path helpers for the e2e module. Anchored to this file's location so they work
 * regardless of the process CWD (Playwright, the lint orchestrator, or an editor
 * task may each invoke from a different directory).
 */
const e2eDir = dirname(dirname(fileURLToPath(import.meta.url)));

export const E2E_DIR = e2eDir;
export const REPO_ROOT = dirname(e2eDir);

/** Absolute path to a file under `e2e/fixtures/`. */
export function fixturePath(...segments: string[]): string {
  return join(e2eDir, "fixtures", ...segments);
}
