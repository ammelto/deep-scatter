#!/usr/bin/env node
/**
 * Single static-check orchestrator, a scaled-down port of oracle's
 * `tools/ci/lint-inventory.mjs`. One command runs the whole static surface so the
 * `loop-until-green` skill (and CI) have a single gate.
 *
 *   node tools/ci/lint-inventory.mjs --report    # read-only survey (always exit 0)
 *   node tools/ci/lint-inventory.mjs --fix       # auto-fix mechanical issues, then survey
 *   node tools/ci/lint-inventory.mjs --enforce   # the gate — non-zero exit if anything fails
 *
 * Covers, in order: ESLint, Prettier, TypeScript (app + e2e), Python ruff, and a
 * cross-language structural lint (folder item counts + file line counts).
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const binDir = join(repoRoot, "node_modules", ".bin");
const bin = (name) => join(binDir, name);

const mode = process.argv.includes("--fix")
  ? "fix"
  : process.argv.includes("--report")
    ? "report"
    : "enforce";

/** Run one step; returns { name, ok }. Streams output so failures are readable. */
function run(name, command, args, opts = {}) {
  process.stdout.write(`\n▶ ${name}: ${command} ${args.join(" ")}\n`);
  const result = spawnSync(command, args, {
    cwd: opts.cwd ?? repoRoot,
    stdio: "inherit",
    env: process.env,
  });
  const ok = result.status === 0;
  process.stdout.write(ok ? `✓ ${name}\n` : `✗ ${name} (exit ${result.status})\n`);
  return { name, ok };
}

if (!existsSync(binDir)) {
  process.stderr.write("node_modules/.bin not found — run `bun install` first.\n");
  process.exit(mode === "report" ? 0 : 1);
}

const results = [];

if (mode === "fix") {
  // Auto-fixers first (they mutate files), then fall through to a fresh survey.
  run("eslint --fix", bin("eslint"), [".", "--fix"]);
  run("prettier --write", bin("prettier"), [".", "--write", "--log-level", "warn"]);
}

results.push(run("eslint", bin("eslint"), ["."]));
results.push(run("prettier", bin("prettier"), [".", "--check", "--log-level", "warn"]));
results.push(run("tsc (app)", bin("tsc"), ["-b", "--noEmit"]));
results.push(run("tsc (e2e)", bin("tsc"), ["-p", "e2e/tsconfig.json"]));
results.push(
  run("ruff (service)", "uv", ["run", "ruff", "check", "."], { cwd: join(repoRoot, "service") }),
);
results.push(
  run("ruff (model)", "uv", ["run", "ruff", "check", "."], { cwd: join(repoRoot, "model") }),
);
results.push(
  run("structure", process.execPath, [join(repoRoot, "tools", "ci", "structure-lint.mjs")]),
);

const failed = results.filter((step) => !step.ok);
process.stdout.write(`\n── summary ──\n`);
for (const step of results) process.stdout.write(`  ${step.ok ? "✓" : "✗"} ${step.name}\n`);

if (mode === "enforce" && failed.length > 0) {
  process.stdout.write(`\n${failed.length} check(s) failed.\n`);
  process.exit(1);
}
process.stdout.write(
  failed.length === 0 ? "\nAll static checks pass.\n" : "\n(report mode — not failing)\n",
);
process.exit(0);
