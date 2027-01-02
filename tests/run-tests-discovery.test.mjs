/**
 * Regression guards for Wave 1 CI & desktop security foundations:
 *   1. Auto-discovery test runner covers all `tests/*.test.mjs` files (zero blind spots).
 *   2. CI & release workflows use strict `npm ci` without `|| npm install` lockfile bypass.
 *   3. Tauri desktop configuration defines a non-null, restrictive CSP.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { discoverTests } from '../scripts/run-tests.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const read = (...parts) => fs.readFileSync(path.join(repoRoot, ...parts), 'utf8');

test('run-tests auto-discovery covers all critical previously omitted test suites', () => {
  const { testFiles, nonCi } = discoverTests();
  assert.ok(testFiles.length >= 110, `expected >= 110 discovered test files, got ${testFiles.length}`);
  const set = new Set(testFiles);
  for (const required of [
    'tests/chain-resilience.test.mjs',
    'tests/durability.test.mjs',
    'tests/health-registry.test.mjs',
    'tests/self-healing-fallback.test.mjs',
    'tests/pqc-drift.integration.test.mjs',
    'tests/pqc-status-no-python-engine-hang.test.mjs',
    'tests/stop-verified-port-owner.test.mjs',
    'tests/fallback-config-bundle.test.mjs',
    'tests/oauth-nonblocking-boot.test.mjs',
    'tests/request-shaping.test.mjs',
    'tests/model-variant-metadata.test.mjs'
  ]) {
    assert.ok(set.has(required), `discovered suite must include ${required}`);
  }
  assert.ok(nonCi.length <= 2, 'NON_CI_TESTS allowlist must stay minimal');
});

test('CI and release workflows enforce deterministic npm ci without fallback', () => {
  for (const wf of ['ci.yml', 'desktop-release.yml']) {
    const raw = read('.github', 'workflows', wf);
    assert.equal(raw.includes('npm ci || npm install'), false, `${wf} must not fall back to npm install`);
    assert.match(raw, /run:\s*npm ci\b/, `${wf} must run strict npm ci`);
  }
});

test('tauri.conf.json defines a strict non-null CSP scoped to loopback dashboard origins', () => {
  const conf = JSON.parse(read('src-tauri', 'tauri.conf.json'));
  const csp = conf?.app?.security?.csp;
  assert.equal(typeof csp, 'string', 'app.security.csp must be a non-null policy string');
  assert.ok(csp.includes("default-src 'self'"), 'CSP must restrict default-src');
  assert.ok(csp.includes("object-src 'none'"), 'CSP must disable object/plugin embeds');
  assert.ok(csp.includes("frame-ancestors 'none'"), 'CSP must forbid framing');
  assert.ok(csp.includes('http://127.0.0.1:11434'), 'CSP must permit the local router dashboard origin');
});
