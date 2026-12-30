import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, chmodSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { scrubbedEnv } from './test-env.mjs';
import { defaultChildPathEnv, getPqcBinPath } from '../build/pqc-bin-path.js';
import { isOllamaCloudPresentedIdBlocked } from '../build/ollama-cloud-catalog.js';
const port = String(28000 + Math.floor(Math.random() * 500));
const baseUrl = `http://127.0.0.1:${port}`;

let serverProcess;
let testHome = '';
let serverLogs = '';

function spawnServer(extraEnv = {}) {
  const child = spawn(process.execPath, ['build/index.js'], {
    cwd: process.cwd(),
    env: {
      ...scrubbedEnv(),
      HOME: testHome,
      USERPROFILE: testHome,
      PORT: port,
      LOCAL_ROUTER_SKIP_PQC_LOAD: 'true',
      LOCAL_ROUTER_SKIP_OLLAMA_ENSURE: 'true',
      LOCAL_ROUTER_FALLBACK_BASE_RETRY_SECONDS: '0',
      LOCAL_ROUTER_DEV: 'true',
      ...extraEnv
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', (chunk) => { serverLogs += chunk.toString(); });
  child.stderr.on('data', (chunk) => { serverLogs += chunk.toString(); });
  return child;
}

async function waitForServerReady(child) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited early.\nLogs:\n${serverLogs}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/version`);
      if (response.ok) return;
    } catch {
      // keep polling
    }
    await delay(100);
  }
  throw new Error(`Server failed to start on ${baseUrl}\nLogs:\n${serverLogs}`);
}

async function stopServer() {
  if (serverProcess && !serverProcess.killed && serverProcess.exitCode === null) {
    serverProcess.kill('SIGTERM');
    await once(serverProcess, 'exit').catch(() => undefined);
  }
}

async function requestJson(pathname, options) {
  const response = await fetch(`${baseUrl}${pathname}`, options);
  const text = await response.text();
  let body = null;
  if (text) {
    try { body = JSON.parse(text); } catch { body = { parseError: true, raw: text }; }
  }
  return { response, body, text };
}

function postJson(pathname, payload) {
  return requestJson(pathname, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

function putJson(pathname, payload) {
  return requestJson(pathname, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

test.before(async () => {
  testHome = mkdtempSync(join(tmpdir(), 'local-router-persist-edits-test-'));
  serverProcess = spawnServer();
  await waitForServerReady(serverProcess);
});

test.after(async () => {
  await stopServer();
  if (testHome) {
    rmSync(testHome, { recursive: true, force: true });
  }
});

test('fallback candidate modifications (add, toggle, remove, empty) persist across restart', async () => {
  const catalog = await requestJson('/api/provider-models?catalog=active');
  assert.equal(catalog.response.status, 200);
  const catalogIds = (catalog.body?.data || [])
    .flatMap((entry) => entry.models || [])
    .map((model) => model.id)
    .filter((id) => typeof id === 'string' && id);
  assert.ok(catalogIds.length >= 2, `Expected at least 2 catalog models, got: ${catalogIds.join(', ')}`);
  const [modelA, modelB] = catalogIds;

  // 1. Add modelA and modelB to system route fallback-models
  const save2 = await postJson('/api/fallback-models', {
    id: 'fallback-models',
    models: [modelA, modelB]
  });
  assert.equal(save2.response.status, 200);
  assert.deepEqual(save2.body?.model?.models, [modelA, modelB]);

  // 2. Toggle modelB disabled (simulate toggle checkbox auto-save)
  const toggleSave = await postJson('/api/fallback-models', {
    id: 'fallback-models',
    modelsText: `${modelA}\n${modelB} disabled`,
    allowShort: true
  });
  assert.equal(toggleSave.response.status, 200);
  assert.deepEqual(toggleSave.body?.model?.disabledModels, [modelB]);

  // 3. Remove modelB leaving 1 model (simulate ✕ remove button auto-save)
  const removeSave = await postJson('/api/fallback-models', {
    id: 'fallback-models',
    modelsText: modelA,
    allowShort: true
  });
  assert.equal(removeSave.response.status, 200);
  assert.deepEqual(removeSave.body?.model?.models, [modelA]);

  // 4. Restart server and verify 1-model chain persisted
  await stopServer();
  serverProcess = spawnServer();
  await waitForServerReady(serverProcess);

  const afterRestart = await requestJson('/api/fallback-models');
  assert.equal(afterRestart.response.status, 200);
  const sysRoute = (afterRestart.body?.data || []).find((r) => r.routeId === 'fallback-models');
  assert.ok(sysRoute, 'fallback-models route should exist');
  assert.deepEqual(sysRoute.models, [modelA], '1-model chain should persist across restart');

  // 5. Empty the chain (simulate removing all candidates)
  const emptySave = await postJson('/api/fallback-models', {
    id: 'fallback-models',
    modelsText: '',
    allowShort: true
  });
  assert.equal(emptySave.response.status, 200);
  assert.deepEqual(emptySave.body?.model?.models, []);

  // 6. Restart server and verify empty chain persisted
  await stopServer();
  serverProcess = spawnServer();
  await waitForServerReady(serverProcess);

  const afterEmptyRestart = await requestJson('/api/fallback-models');
  const sysRouteEmpty = (afterEmptyRestart.body?.data || []).find((r) => r.routeId === 'fallback-models');
  assert.ok(sysRouteEmpty, 'fallback-models route should exist');
  assert.deepEqual(sysRouteEmpty.models, [], 'empty chain should persist across restart');
});

test('router settings export/import/reset persists fallback routes and settings', async () => {
  const catalog = await requestJson('/api/provider-models?catalog=active');
  const catalogIds = (catalog.body?.data || [])
    .flatMap((entry) => (entry.models || []).map((model) => ({ provider: entry.provider, model })))
    .filter(({ provider, model }) => (
      typeof model?.id === 'string'
      && model.id
      && (provider !== 'ollama' || !isOllamaCloudPresentedIdBlocked(model.id, model.model || '', false))
    ))
    .map(({ model }) => model.id);
  const [modelA, modelB] = catalogIds;

  // Import router settings via PUT /api/router-settings
  const importRes = await putJson('/api/router-settings', {
    fallbackModelsText: `${modelA}\n${modelB}`
  });
  assert.equal(importRes.response.status, 200);
  assert.equal(importRes.body?.success, true);

  // Check GET /api/router-settings returns synchronized text and routes
  const exportRes = await requestJson('/api/router-settings');
  assert.equal(exportRes.response.status, 200);
  assert.match(exportRes.body?.fallbackModelsText || '', new RegExp(modelA));
  assert.ok(Array.isArray(exportRes.body?.routes));

  // Restart server and verify imported settings persisted to fallback-models.json
  await stopServer();
  serverProcess = spawnServer();
  await waitForServerReady(serverProcess);

  const routesAfterImport = await requestJson('/api/fallback-models');
  const sysRoute = (routesAfterImport.body?.data || []).find((r) => r.routeId === 'fallback-models');
  assert.deepEqual(sysRoute?.models, [modelA, modelB]);

  // Reset router settings via DELETE /api/router-settings
  const deleteRes = await requestJson('/api/router-settings', { method: 'DELETE' });
  assert.equal(deleteRes.response.status, 200);

  // Restart server and verify reset persisted
  await stopServer();
  serverProcess = spawnServer();
  await waitForServerReady(serverProcess);

  const routesAfterReset = await requestJson('/api/fallback-models');
  const sysRouteReset = (routesAfterReset.body?.data || []).find((r) => r.routeId === 'fallback-models');
  assert.deepEqual(sysRouteReset?.models, []);
});

test('router-settings.json is the only chain file written after boot', async () => {
  // Single-source contract (2026-11-20): router-settings.json is THE chain
  // definition and the only file written. `fallback-models.json` is read once
  // for migration and then never touched again — measured before this change on
  // the operator's host: the checkout copy held 19 steps and the machine copy 17,
  // so which chain ran depended on which loader won.
  await stopServer();

  const configDir = join(testHome, '.config', 'local-router');
  mkdirSync(configDir, { recursive: true });

  // A legacy machine copy that disagrees with the authoritative file.
  const legacyPath = join(configDir, 'fallback-models.json');
  writeFileSync(legacyPath, JSON.stringify({
    version: 1,
    routes: [{ id: 'fallback-models', models: ['stale-model-1'] }]
  }, null, 2));
  const legacyBefore = readFileSync(legacyPath, 'utf8');

  // The single source carries the real chain
  writeFileSync(join(configDir, 'router-settings.json'), JSON.stringify({
    fallbackModelsText: 'stale-model-1\nstale-model-2'
  }, null, 2));

  serverProcess = spawnServer();
  await waitForServerReady(serverProcess);

  const routes = await requestJson('/api/fallback-models');
  const sysRoute = (routes.body?.data || []).find((r) => r.routeId === 'fallback-models');
  assert.deepEqual(sysRoute?.models, ['stale-model-1', 'stale-model-2'], 'router-settings.json must be applied at boot over the legacy file');

  // Drive a write through the API, then prove the machine copy was not rewritten.
  await requestJson('/api/fallback-models', {
    method: 'POST',
    body: JSON.stringify({ id: 'fallback-models', models: ['stale-model-1'] })
  });
  assert.equal(readFileSync(legacyPath, 'utf8'), legacyBefore,
    'the machine-local fallback-models.json must never be written again');
});

test('mixed-tier authored fallback-models order survives restart verbatim without bumping sync metadata and exports identically', async () => {
  const catalog = await requestJson('/api/provider-models?catalog=active');
  assert.equal(catalog.response.status, 200);
  const allModels = (catalog.body?.data || [])
    .flatMap((entry) => (entry.models || []).map((model) => ({ ...model, provider: model.provider || entry.provider })))
    .filter((model) => typeof model?.id === 'string' && model.id);

  // Pick a paid model and two free models (with at least one free model having
  // a large context window) so the old boot-time cost-tier sort would have
  // moved the free models ahead of the paid model on restart.
  const paidModel = allModels.find((m) => String(m.tier || '').toLowerCase() === 'paid' && m.provider !== 'antigravity' && m.provider !== 'github-copilot' && m.provider !== 'cursor');
  const freeModels = allModels.filter((m) => String(m.tier || '').toLowerCase() === 'free' || m.id.endsWith('-free'));
  assert.ok(paidModel, 'Expected at least one paid catalog model');
  assert.ok(freeModels.length >= 2, `Expected at least 2 free catalog models, got ${freeModels.length}`);

  // Deliberately place paid model FIRST, an unknown/custom step SECOND, and two free models LAST.
  const desiredOrder = [
    paidModel.id,
    freeModels[0].id,
    'custom-peer-machine-step',
    freeModels[1].id
  ];

  // Author via PUT /api/router-settings (allows custom/unregistered peer steps)
  const putRes = await putJson('/api/router-settings', {
    fallbackModelsText: desiredOrder.join('\n')
  });
  assert.equal(putRes.response.status, 200);

  const settingsPath = join(testHome, '.config', 'local-router', 'router-settings.json');
  const beforeDisk = JSON.parse(readFileSync(settingsPath, 'utf8'));
  const metaBefore = beforeDisk.fallbackMeta;
  assert.ok(metaBefore && typeof metaBefore.revision === 'number' && metaBefore.revision >= 1, 'Expected fallbackMeta to be stamped on save');

  // Verify live export matches the exact authored order immediately
  const exportBefore = await requestJson('/api/config/fallback/export');
  assert.equal(exportBefore.response.status, 200);
  const exportedBundleBefore = JSON.parse(exportBefore.body?.config || '{}');
  assert.equal(exportedBundleBefore.fallbackModelsText, desiredOrder.join('\n'));
  const exportedSysRouteBefore = (exportedBundleBefore.routes || []).find((r) => r.id === 'fallback-models');
  assert.deepEqual(exportedSysRouteBefore?.models, desiredOrder);

  // Restart server — boot migrations MUST NOT reorder or bump fallbackMeta
  await stopServer();
  serverProcess = spawnServer();
  await waitForServerReady(serverProcess);

  const afterRestart = await requestJson('/api/fallback-models');
  assert.equal(afterRestart.response.status, 200);
  const sysRouteAfter = (afterRestart.body?.data || []).find((r) => r.routeId === 'fallback-models');
  assert.deepEqual(
    sysRouteAfter?.models,
    desiredOrder,
    'Operator-authored mixed-tier order must survive restart verbatim (never silently reordered by cost tier)'
  );

  const afterDisk = JSON.parse(readFileSync(settingsPath, 'utf8'));
  assert.deepEqual(
    afterDisk.fallbackMeta,
    metaBefore,
    'Boot must not bump fallbackMeta revision/updatedAt or trigger unsolicited cloud sync pushes'
  );

  const exportAfter = await requestJson('/api/config/fallback/export');
  assert.equal(exportAfter.response.status, 200);
  const exportedBundleAfter = JSON.parse(exportAfter.body?.config || '{}');
  assert.equal(exportedBundleAfter.fallbackModelsText, desiredOrder.join('\n'));
  const exportedSysRouteAfter = (exportedBundleAfter.routes || []).find((r) => r.id === 'fallback-models');
  assert.deepEqual(exportedSysRouteAfter?.models, desiredOrder);
});

test('getPqcBinPath resolves pqc-secrets outside a repo checkout and rejects directories or invalid overrides', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'local-router-pqc-bin-test-'));
  try {
    const emptyBundle = join(scratch, 'app', 'Resources');
    const emptyCwd = join(scratch, 'cwd');
    const fakeHome = join(scratch, 'home');
    const userBin = join(fakeHome, '.local', 'bin');
    const customPathBin = join(scratch, 'custom-path');
    mkdirSync(emptyBundle, { recursive: true });
    mkdirSync(emptyCwd, { recursive: true });
    mkdirSync(userBin, { recursive: true });
    mkdirSync(customPathBin, { recursive: true });

    const isWin = process.platform === 'win32';
    const binName = isWin ? 'pqc-secrets.cmd' : 'pqc-secrets';

    // 1. A directory named `pqc-secrets` must be ignored (not returned as a binary).
    mkdirSync(join(userBin, binName), { recursive: true });
    const dirIgnored = getPqcBinPath({
      env: { PATH: isWin ? 'C:\\Windows\\System32' : '/usr/bin:/bin', HOME: fakeHome, USERPROFILE: fakeHome },
      cwd: emptyCwd,
      bundleDir: emptyBundle,
      homeDir: fakeHome
    });
    assert.notEqual(dirIgnored, join(userBin, binName), 'Directory named pqc-secrets must never be treated as executable');
    rmSync(join(userBin, binName), { recursive: true, force: true });

    // 2. Packaged desktop launch (minimal GUI PATH, no repo bin/) resolves ~/.local/bin/pqc-secrets.
    const homeBinFile = join(userBin, binName);
    writeFileSync(homeBinFile, isWin ? '@echo off\r\n' : '#!/bin/sh\nexit 0\n', 'utf8');
    if (!isWin) chmodSync(homeBinFile, 0o755);

    const fromHomeBin = getPqcBinPath({
      env: { PATH: isWin ? 'C:\\Windows\\System32' : '/usr/bin:/bin', HOME: fakeHome, USERPROFILE: fakeHome },
      cwd: emptyCwd,
      bundleDir: emptyBundle,
      homeDir: fakeHome
    });
    assert.equal(fromHomeBin, homeBinFile);

    // 3. Explicit PQC_SECRETS_BIN overrides cleanly when valid, and fails closed if missing or relative.
    const overrideBin = join(customPathBin, 'custom-pqc');
    writeFileSync(overrideBin, isWin ? '@echo off\r\n' : '#!/bin/sh\nexit 0\n', 'utf8');
    if (!isWin) chmodSync(overrideBin, 0o755);

    assert.equal(
      getPqcBinPath({
        env: { PQC_SECRETS_BIN: overrideBin, HOME: fakeHome, USERPROFILE: fakeHome },
        cwd: emptyCwd,
        bundleDir: emptyBundle,
        homeDir: fakeHome
      }),
      overrideBin
    );
    assert.equal(
      getPqcBinPath({
        env: { PQC_SECRETS_BIN: join(scratch, 'does-not-exist'), HOME: fakeHome, USERPROFILE: fakeHome },
        cwd: emptyCwd,
        bundleDir: emptyBundle,
        homeDir: fakeHome
      }),
      '',
      'Invalid explicit PQC_SECRETS_BIN must fail closed'
    );
    assert.equal(
      getPqcBinPath({
        env: { PQC_SECRETS_BIN: './relative/pqc-secrets', HOME: fakeHome, USERPROFILE: fakeHome },
        cwd: emptyCwd,
        bundleDir: emptyBundle,
        homeDir: fakeHome
      }),
      '',
      'Relative PQC_SECRETS_BIN must fail closed'
    );

    // 4. When ~/.local/bin has no binary, an absolute directory on PATH resolves it (while `.` is ignored).
    rmSync(homeBinFile, { force: true });
    const pathBinFile = join(customPathBin, binName);
    writeFileSync(pathBinFile, isWin ? '@echo off\r\n' : '#!/bin/sh\nexit 0\n', 'utf8');
    if (!isWin) chmodSync(pathBinFile, 0o755);

    const sep = isWin ? ';' : ':';
    assert.equal(
      getPqcBinPath({
        env: { PATH: `.${sep}${customPathBin}`, HOME: fakeHome, USERPROFILE: fakeHome },
        cwd: emptyCwd,
        bundleDir: emptyBundle,
        homeDir: fakeHome
      }),
      pathBinFile
    );

    // 5. defaultChildPathEnv keeps minimal GUI PATH entries first and appends user/tool dirs without duplicates.
    const childPath = defaultChildPathEnv({
      env: { PATH: '/usr/bin:/bin', HOME: '/Users/example' },
      homeDir: '/Users/example',
      platform: 'darwin'
    });
    const parts = childPath.split(':');
    assert.equal(parts[0], '/usr/bin');
    assert.equal(parts[1], '/bin');
    assert.ok(parts.includes('/Users/example/.local/bin'));
    assert.ok(parts.includes('/opt/homebrew/bin'));
    assert.equal(new Set(parts).size, parts.length, 'defaultChildPathEnv must deduplicate entries');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
