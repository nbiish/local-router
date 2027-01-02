#!/usr/bin/env node
/**
 * Cross-platform auto-discovery test runner for `tests/`.
 *
 * Replaces the hand-maintained file list in package.json so new `*.test.mjs`
 * files can never be silently omitted from CI. Every `.mjs` file in `tests/`
 * must either match `*.test.mjs` (run in CI) or appear in one of the explicit
 * allowlists below; any uncategorized file or stale allowlist entry fails
 * closed.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const testsDir = path.join(repoRoot, 'tests');

/** Shared helper modules imported by test suites (not standalone tests). */
const TEST_HELPER_FILES = new Set([
  'test-env.mjs'
]);

/**
 * Explicitly non-CI test scripts, with the reason each is excluded from the
 * hermetic CI run. Keep this list minimal and documented.
 */
const NON_CI_TESTS = new Map([
  ['test-update-checker.mjs', 'Performs live network git ls-remote / GitHub API calls (not hermetic)']
]);

export function discoverTests(dir = testsDir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en'));

  const present = new Set(entries);
  const errors = [];

  for (const helper of TEST_HELPER_FILES) {
    if (!present.has(helper)) {
      errors.push(`Stale TEST_HELPER_FILES entry (file missing): tests/${helper}`);
    }
  }
  for (const skipped of NON_CI_TESTS.keys()) {
    if (!present.has(skipped)) {
      errors.push(`Stale NON_CI_TESTS entry (file missing): tests/${skipped}`);
    }
  }

  const testFiles = [];
  for (const name of entries) {
    if (TEST_HELPER_FILES.has(name) || NON_CI_TESTS.has(name)) continue;
    if (name.endsWith('.test.mjs')) {
      testFiles.push(path.posix.join('tests', name));
    } else {
      errors.push(
        `Uncategorized .mjs file in tests/: tests/${name} `
        + '(rename to *.test.mjs or document in TEST_HELPER_FILES / NON_CI_TESTS)'
      );
    }
  }

  if (errors.length > 0) {
    throw new Error(`Test discovery failed closed:\n- ${errors.join('\n- ')}`);
  }

  return {
    testFiles,
    helpers: [...TEST_HELPER_FILES].sort(),
    nonCi: [...NON_CI_TESTS.entries()].map(([file, reason]) => ({ file, reason }))
  };
}

function main() {
  const args = process.argv.slice(2);
  const { testFiles, nonCi } = discoverTests();

  if (args.includes('--list')) {
    console.log(JSON.stringify({ count: testFiles.length, testFiles, nonCi }, null, 2));
    process.exit(0);
  }

  const selected = args.filter((arg) => !arg.startsWith('-'));
  const targets = selected.length > 0 ? selected : testFiles;

  console.log(`[run-tests] Running ${targets.length} test file(s) (skipped non-CI: ${nonCi.length})`);
  const res = spawnSync(
    process.execPath,
    ['--test', '--test-concurrency=1', ...targets],
    {
      cwd: repoRoot,
      stdio: 'inherit'
    }
  );

  if (res.error) {
    console.error('[run-tests] Failed to spawn node --test:', res.error.message);
    process.exit(1);
  }
  process.exit(res.status ?? 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
