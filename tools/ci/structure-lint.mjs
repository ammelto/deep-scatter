#!/usr/bin/env node
/**
 * Cross-language structural lint: keeps modules small and splittable.
 *
 *   - No directory may hold more than MAX_ITEMS direct children (files + subdirs),
 *     counting `__init__.py` and other package boilerplate as children.
 *   - No source file may exceed MAX_LINES physical lines.
 *
 * Unlike ESLint (TS-only) and ruff (Python-only), this runs over the whole repo
 * regardless of language, so it lives as its own orchestrator step rather than as
 * a per-linter rule. It walks the *tracked* tree (`git ls-files`), so anything
 * gitignored — generated datasets (model/out, *_generated, era5_cache), build
 * output, node_modules — is invisible for free. Committed-but-non-source data
 * (the strewn-field JSON/parquet/npz datasets, lockfiles, binaries) is excluded
 * explicitly below.
 *
 *   node tools/ci/structure-lint.mjs            # enforce — non-zero exit on any violation
 *   node tools/ci/structure-lint.mjs --report   # survey only, always exit 0
 */
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_ITEMS = 8;
const MAX_LINES = 600;

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const reportOnly = process.argv.includes("--report");

// Committed data that isn't source code — these are the "generated datasets which
// are going to be huge" the rule is not meant to police. Directory prefixes are
// matched against the repo-relative POSIX path.
const IGNORE_DIR_PREFIXES = [
  "service/app/data/", // strewn-field / site-cone JSON datasets served by the API
  "model/synthetic/data/", // metbull DOM archive, climatology npz, fell-site JSON
  "model/data/", // exported trajectory parquet
];

// File extensions that are data or vendored artifacts, never hand-edited source.
const IGNORE_EXTENSIONS = new Set([
  "lock", // bun.lock, uv.lock
  "npz",
  "parquet",
  "gz",
  "csv",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "ico",
  "woff",
  "woff2",
  "ttf",
  "otf",
  "pdf",
]);

// The repo root is not a "module": its contents (package.json, tsconfig*, vite/
// eslint config, server.ts, README, …) are largely fixed by tooling convention and
// can't be relocated, so the item budget doesn't apply to it. Its subdirectories
// and files are still checked.
const EXEMPT_DIRS = new Set(["."]);

function extensionOf(path) {
  const dot = path.lastIndexOf(".");
  const slash = path.lastIndexOf("/");
  return dot > slash ? path.slice(dot + 1).toLowerCase() : "";
}

function isIgnored(path) {
  if (IGNORE_DIR_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  return IGNORE_EXTENSIONS.has(extensionOf(path));
}

function trackedFiles() {
  const result = spawnSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8" });
  if (result.status !== 0) {
    process.stderr.write(`git ls-files failed:\n${result.stderr}\n`);
    process.exit(1);
  }
  return result.stdout.split("\0").filter((path) => path && !isIgnored(path));
}

function physicalLineCount(absPath) {
  const text = readFileSync(absPath, "utf8");
  if (text.length === 0) return 0;
  let lines = 0;
  for (const char of text) if (char === "\n") lines += 1;
  if (!text.endsWith("\n")) lines += 1; // count a final, unterminated line
  return lines;
}

const files = trackedFiles();

// Map every directory to the set of its distinct direct children (files or subdirs).
const childrenByDir = new Map();
const addChild = (dir, child) => {
  let set = childrenByDir.get(dir);
  if (!set) childrenByDir.set(dir, (set = new Set()));
  set.add(child);
};

for (const path of files) {
  const segments = path.split("/");
  for (let depth = 0; depth < segments.length; depth++) {
    const parent = depth === 0 ? "." : segments.slice(0, depth).join("/");
    addChild(parent, segments[depth]);
  }
}

const folderViolations = [];
for (const [dir, children] of childrenByDir) {
  if (EXEMPT_DIRS.has(dir)) continue;
  if (children.size > MAX_ITEMS) folderViolations.push({ dir, count: children.size });
}
folderViolations.sort((a, b) => b.count - a.count);

const fileViolations = [];
for (const path of files) {
  const abs = join(repoRoot, path);
  // Skip anything that isn't a regular file (e.g. submodule gitlinks).
  if (!statSync(abs, { throwIfNoEntry: false })?.isFile()) continue;
  const lines = physicalLineCount(abs);
  if (lines > MAX_LINES) fileViolations.push({ path, lines });
}
fileViolations.sort((a, b) => b.lines - a.lines);

if (folderViolations.length > 0) {
  process.stdout.write(`\n✗ Folders with more than ${MAX_ITEMS} items:\n`);
  for (const { dir, count } of folderViolations) {
    process.stdout.write(`    ${String(count).padStart(4)} items  ${dir}/\n`);
  }
}
if (fileViolations.length > 0) {
  process.stdout.write(`\n✗ Files with more than ${MAX_LINES} lines:\n`);
  for (const { path, lines } of fileViolations) {
    process.stdout.write(`    ${String(lines).padStart(5)} lines  ${path}\n`);
  }
}

const total = folderViolations.length + fileViolations.length;
if (total === 0) {
  process.stdout.write(
    `structure-lint: clean (≤${MAX_ITEMS} items/dir, ≤${MAX_LINES} lines/file).\n`,
  );
  process.exit(0);
}

process.stdout.write(
  `\nstructure-lint: ${folderViolations.length} oversized folder(s), ${fileViolations.length} oversized file(s).\n` +
    `Split large folders into sub-modules and large files by concern.\n`,
);
process.exit(reportOnly ? 0 : 1);
