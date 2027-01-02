import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

import { scrubbedEnv } from './test-env.mjs';

const require = createRequire(import.meta.url);
const { ml_kem768 } = require('@noble/post-quantum/ml-kem.js');

const { healthRegistry } = await import('../build/health-registry.js');
const { findPermanentModelErrors } = await import('../build/trajectories.js');
const {
  setProviderUsagePolicyOverride,
  setProviderUsagePolicyOverrides,
  usagePolicyFor
} = await import('../build/usage-policy-table.js');
const {
  FALLBACK_BUNDLE_SCHEMA,
  buildFallbackBundle,
  bundleToRouterSettings,
  parseFallbackBundle,
  serializeFallbackBundle
} = await import('../build/fallback-config-bundle.js');
const {
  decryptFallbackEnvelope,
  encryptFallbackEnvelope
} = await import('../build/fallback-cloud-sync.js');
const { base64urlEncode, computeDevicePubHash } = await import('../build/pqc-entitlement.js');
const {
  getWanOfflineStatus,
  isLocalBackendProvider,
  isWanOfflineError,
  noteWanOfflineIfApplicable,
  resetWanOfflineCircuit
} = await import('../build/index.js');
const { renderFallbackPage } = await import('../build/ui/pages/fallback.js');

function makeIdentity(deviceId) {
  const { publicKey, secretKey } = ml_kem768.keygen();
  const publicKeyB64 = base64urlEncode(publicKey);
  const secretKeyB64 = base64urlEncode(secretKey);
  return {
    schema: 1,
    deviceId,
    algorithm: 'ML-KEM-768',
    publicKeyB64,
    secretKeyB64,
    devicePubHash: computeDevicePubHash(publicKeyB64),
    createdAt: new Date().toISOString()
  };
}

test('non-evidence proxy_runtime and empty_completion failures do not pollute history or failureRate', () => {
  healthRegistry.reset();
  const now = Date.now();
  healthRegistry.recordOutcome({
    chainId: 'fallback-models',
    model: 'openrouter-clean-model',
    outcome: 'failed',
    errorType: 'proxy_runtime',
    at: now
  });
  healthRegistry.recordOutcome({
    chainId: 'fallback-models',
    model: 'openrouter-clean-model',
    outcome: 'failed',
    errorType: 'empty_completion',
    at: now + 100
  });
  const diag = healthRegistry.diagnostics('fallback-models', 'openrouter-clean-model', now + 200);
  assert.equal(diag.quarantined, false);
  assert.equal(diag.lastFailureAt, null, 'proxy_runtime must not stamp lastFailureAt');
  assert.equal(diag.failureRate, null, 'proxy_runtime must not pollute 24h failureRate');
  assert.equal(healthRegistry.autoDisableCandidates(now + 48 * 3_600_000).length, 0);
});

test('retryMemberNow and clearMemberStreak persist clearedAt watermark and suppress older trajectory advisories', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-wave2-health-'));
  const stateFile = path.join(tmpDir, 'quarantine-state.json');
  const prevStateEnv = process.env.LOCAL_ROUTER_HEALTH_STATE;
  process.env.LOCAL_ROUTER_HEALTH_STATE = stateFile;
  try {
    healthRegistry.reset();
    const t0 = Date.now();
    for (let i = 0; i < 4; i += 1) {
      healthRegistry.recordOutcome({
        chainId: 'fallback-models',
        model: 'antigravity-gemini-4-neon-medium',
        outcome: 'failed',
        errorType: 'upstream_model_not_found',
        at: t0 + i * 1000
      });
    }
    assert.equal(healthRegistry.mayAttempt('fallback-models', 'antigravity-gemini-4-neon-medium').allowed, false);
    assert.equal(healthRegistry.permanentFailureCandidates(3).length, 1);

    // Retry Now lifts quarantine immediately
    assert.equal(healthRegistry.retryMemberNow('fallback-models', 'antigravity-gemini-4-neon-medium'), true);
    assert.equal(healthRegistry.mayAttempt('fallback-models', 'antigravity-gemini-4-neon-medium').allowed, true);

    // Clear Streak resets permanentFailures + sets durable clearedAt watermark
    const clearTime = t0 + 10_000;
    const cleared = healthRegistry.clearMemberStreak('fallback-models', 'antigravity-gemini-4-neon-medium', clearTime);
    assert.equal(cleared.clearedAt, clearTime);
    assert.equal(healthRegistry.permanentFailureCandidates(3).length, 0);

    // Reload from disk and confirm clearedAt watermark survives restart
    healthRegistry.reset();
    assert.equal(healthRegistry.load(stateFile), 'loaded');
    assert.equal(healthRegistry.memberClearedAt('fallback-models', 'antigravity-gemini-4-neon-medium'), clearTime);

    // Older trajectories before clearTime are ignored; newer failures after clearTime surface again
    const oldRecords = [0, 1, 2, 3].map((i) => ({
      timestamp: new Date(t0 + i * 1000).toISOString(),
      routeId: 'fallback-models',
      stages: [{ targetModel: 'antigravity-gemini-4-neon-medium', outcome: 'failed', errorType: 'upstream_model_not_found', status: 404 }]
    }));
    const suppressed = findPermanentModelErrors(
      oldRecords,
      3,
      (routeId, model) => healthRegistry.memberClearedAt(routeId === '(direct)' ? null : routeId, model)
    );
    assert.equal(suppressed.length, 0, 'trajectories at or before clearedAt must not resurrect advisory');

    const newRecords = [0, 1, 2].map((i) => ({
      timestamp: new Date(clearTime + 5000 + i * 1000).toISOString(),
      routeId: 'fallback-models',
      stages: [{ targetModel: 'antigravity-gemini-4-neon-medium', outcome: 'failed', errorType: 'upstream_model_not_found', status: 404 }]
    }));
    const resurfaced = findPermanentModelErrors(
      [...oldRecords, ...newRecords],
      3,
      (routeId, model) => healthRegistry.memberClearedAt(routeId === '(direct)' ? null : routeId, model)
    );
    assert.equal(resurfaced.length, 1, 'new failures after clearedAt must still surface');
  } finally {
    healthRegistry.reset();
    if (prevStateEnv === undefined) delete process.env.LOCAL_ROUTER_HEALTH_STATE;
    else process.env.LOCAL_ROUTER_HEALTH_STATE = prevStateEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('WAN-offline fast-circuit trips strictly on socket/DNS outage codes and never blocks local backends', () => {
  resetWanOfflineCircuit();
  try {
    assert.equal(isWanOfflineError({ cause: { code: 'ENOTFOUND' } }).offline, true);
    assert.equal(isWanOfflineError({ code: 'EAI_AGAIN' }).offline, true);
    assert.equal(isWanOfflineError({ cause: { code: 'ENETUNREACH' } }).offline, true);
    assert.equal(isWanOfflineError({ cause: { code: 'EHOSTUNREACH' } }).offline, true);
    assert.equal(isWanOfflineError({ cause: { code: 'ECONNREFUSED' } }).offline, false);
    assert.equal(isWanOfflineError({ cause: { code: 'ETIMEDOUT' } }).offline, false);

    assert.equal(isLocalBackendProvider('ollama'), true);
    assert.equal(isLocalBackendProvider('llama-cpp'), true);
    assert.equal(isLocalBackendProvider('unsloth'), true);
    assert.equal(isLocalBackendProvider('openrouter'), false);

    const t0 = 1_700_000_000_000;
    // Local backend error never trips WAN-offline circuit
    assert.equal(noteWanOfflineIfApplicable('ollama', { cause: { code: 'ENOTFOUND' } }, t0), false);
    assert.equal(getWanOfflineStatus('openrouter', t0 + 100).skip, false);

    // Cloud DNS/socket outage trips 12s fast-circuit for cloud providers ONLY
    assert.equal(noteWanOfflineIfApplicable('openrouter', { cause: { code: 'ENOTFOUND' } }, t0), true);
    const cloudStatus = getWanOfflineStatus('zai', t0 + 1000);
    assert.equal(cloudStatus.skip, true);
    assert.equal(cloudStatus.code, 'ENOTFOUND');

    // Local backends MUST remain eligible while WAN is offline
    assert.equal(getWanOfflineStatus('ollama', t0 + 1000).skip, false);
    assert.equal(getWanOfflineStatus('llama-cpp', t0 + 1000).skip, false);
    assert.equal(getWanOfflineStatus('unsloth', t0 + 1000).skip, false);

    // Circuit auto-expires after TTL
    assert.equal(getWanOfflineStatus('zai', t0 + 15_000).skip, false);
  } finally {
    resetWanOfflineCircuit();
  }
});

test('usagePolicyFor preserves built-in reprobeMinutes on rolling subscription overrides (bounded by window)', () => {
  try {
    setProviderUsagePolicyOverride('zai', { enabled: true, windowHours: 6 });
    const zai6h = usagePolicyFor('zai');
    assert.equal(zai6h.class, 'subscription');
    assert.equal(zai6h.windowMinutes, 360);
    assert.equal(zai6h.reprobeMinutes, 15, 'built-in rolling reprobeMinutes must be preserved');
    assert.equal(zai6h.maxReprobeMinutes, 30, 'built-in maxReprobeMinutes must be preserved');

    setProviderUsagePolicyOverride('zai', { enabled: true, windowHours: 0.25 });
    const zai15m = usagePolicyFor('zai');
    assert.equal(zai15m.windowMinutes, 15);
    assert.equal(zai15m.reprobeMinutes, 15);
    assert.equal(zai15m.maxReprobeMinutes, 15, 'maxReprobeMinutes must never exceed operator windowMinutes');
  } finally {
    setProviderUsagePolicyOverrides({});
  }
});

test('fallback bundle and PQC cloud sync round-trip providerSubscriptionLimits while stripping private notes from cloud', () => {
  const settings = {
    fallbackModelsText: 'zai-glm-5.4\nopenrouter-model-a',
    routes: [{ id: 'fallback-models', models: ['zai-glm-5.4', 'openrouter-model-a'] }],
    providerSubscriptionLimits: {
      zai: { enabled: true, windowHours: 6, note: 'personal billing note do not upload' },
      'xiaomi-mimo': { enabled: true, windowHours: 4 }
    }
  };

  // Portable bundle preserves overrides and rejects malformed overrides
  const bundle = buildFallbackBundle(settings);
  const parsed = parseFallbackBundle(serializeFallbackBundle(bundle));
  assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.error);
  const restored = bundleToRouterSettings(parsed.bundle);
  assert.equal(restored.providerSubscriptionLimits.zai.windowHours, 6);
  assert.equal(restored.providerSubscriptionLimits['xiaomi-mimo'].windowHours, 4);

  const badBundle = parseFallbackBundle(JSON.stringify({
    schema: FALLBACK_BUNDLE_SCHEMA,
    exportedAt: '2027-01-02T00:00:00Z',
    fallbackModelsText: 'zai-glm-5.4',
    routes: [],
    providerSubscriptionLimits: { zai: { enabled: true, windowHours: 9999 } }
  }));
  assert.equal(badBundle.ok, false);

  // Cloud sync encrypts providerSubscriptionLimits but strips free-text `note`
  const dev = makeIdentity('mac-wave2-1');
  const meta = { updatedAt: '2027-01-02T08:00:00.000Z', revision: 2, originDeviceId: dev.deviceId };
  const enc = encryptFallbackEnvelope({
    accountId: 'acc-wave2',
    settings,
    meta,
    recipients: [{ deviceId: dev.deviceId, devicePubHash: dev.devicePubHash, mlKemPublicKey: dev.publicKeyB64 }]
  });
  const dec = decryptFallbackEnvelope({
    accountId: 'acc-wave2',
    ciphertextB64: enc.ciphertextB64,
    saltB64: enc.saltB64,
    identity: dev
  });
  assert.equal(dec.providerSubscriptionLimits.zai.enabled, true);
  assert.equal(dec.providerSubscriptionLimits.zai.windowHours, 6);
  assert.equal(dec.providerSubscriptionLimits.zai.note, undefined, 'free-text note must never travel in cloud sync');
  assert.equal(dec.providerSubscriptionLimits['xiaomi-mimo'].windowHours, 4);
});

test('POST /api/health/member-action supports retry_now, clear_streak, and disable with non-empty chain guard', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-wave2-api-'));
  const port = String(19100 + Math.floor(Math.random() * 250));
  const base = `http://127.0.0.1:${port}`;
  const env = {
    ...scrubbedEnv(),
    HOME: home,
    USERPROFILE: home,
    PORT: port,
    LOCAL_ROUTER_CONFIG_DIR: home,
    LOCAL_ROUTER_HEALTH_STATE: path.join(home, 'quarantine.json'),
    LOCAL_ROUTER_SKIP_OLLAMA_ENSURE: 'true',
    LOCAL_ROUTER_SKIP_PQC_LOAD: 'true',
    LOCAL_ROUTER_SKIP_OS_ENV: '1',
    LOCAL_ROUTER_DEV: 'true'
  };
  const proc = spawn(process.execPath, ['build/index.js'], { env });
  try {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${base}/api/version`);
        if (res.ok) break;
      } catch { /* wait */ }
      await new Promise((r) => setTimeout(r, 200));
    }

    // Seed a 2-step chain
    const seedRes = await fetch(`${base}/api/router-settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        fallbackModelsText: 'zai-glm-5.4\nopenrouter-step-two',
        routes: [{ id: 'fallback-models', models: ['zai-glm-5.4', 'openrouter-step-two'] }]
      })
    });
    assert.equal(seedRes.status, 200);

    // Invalid action -> 400
    const badAction = await fetch(`${base}/api/health/member-action`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chainId: 'fallback-models', model: 'zai-glm-5.4', action: 'nuke' })
    });
    assert.equal(badAction.status, 400);

    // retry_now -> 200
    const retryRes = await fetch(`${base}/api/health/member-action`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chainId: 'fallback-models', model: 'zai-glm-5.4', action: 'retry_now' })
    });
    assert.equal(retryRes.status, 200);
    assert.equal((await retryRes.json()).ok, true);

    // clear_streak -> 200 with clearedAt
    const clearRes = await fetch(`${base}/api/health/member-action`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chainId: 'fallback-models', model: 'zai-glm-5.4', action: 'clear_streak' })
    });
    assert.equal(clearRes.status, 200);
    const clearBody = await clearRes.json();
    assert.equal(clearBody.ok, true);
    assert.equal(typeof clearBody.clearedAt, 'number');

    // disable step 1 -> 200, enabledRemaining: 1
    const disable1 = await fetch(`${base}/api/health/member-action`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chainId: 'fallback-models', model: 'zai-glm-5.4', action: 'disable' })
    });
    assert.equal(disable1.status, 200);
    const d1Body = await disable1.json();
    assert.equal(d1Body.ok, true);
    assert.equal(d1Body.enabledRemaining, 1);

    // disable last remaining enabled step -> 400 (non-empty chain guard!)
    const disableLast = await fetch(`${base}/api/health/member-action`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chainId: 'fallback-models', model: 'openrouter-step-two', action: 'disable' })
    });
    assert.equal(disableLast.status, 400);
    const lastBody = await disableLast.json();
    assert.equal(lastBody.ok, false);
    assert.match(lastBody.error, /last enabled step/i);
  } finally {
    proc.kill();
    await once(proc, 'exit').catch(() => {});
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('fallback page legend includes Sub/Cooldown chips and saveProviderSubscriptionLimit rolls back on error', async () => {
  const html = renderFallbackPage({ defaultFallbackModelsText: 'zai-glm-5.4' });
  assert.ok(html.includes('Sub · Xh'), 'fallback legend must include Sub · Xh chip');
  assert.ok(html.includes('Cooldown'), 'fallback legend must include Cooldown chip');
  assert.ok(html.includes('function runHealthMemberAction'), 'layout must expose runHealthMemberAction');
  assert.ok(html.includes('function findElementByDataAttr'), 'layout must use safe attribute lookup helper');

  // Extract inline script block containing saveProviderSubscriptionLimit and execute rollback test in VM
  const start = html.indexOf('function findElementByDataAttr(');
  const end = html.indexOf('function scrollToOAuthSection(', start);
  assert.ok(start >= 0 && end > start, 'expected saveProviderSubscriptionLimit block in layout');
  const snippet = html.slice(start, end);

  const statusEl = { innerText: '', getAttribute: (a) => (a === 'data-sub-limit-status' ? 'zai' : null) };
  const toggleEl = { checked: false, getAttribute: (a) => (a === 'data-sub-limit-toggle' ? 'zai' : null) };
  const hoursEl = { value: '8', disabled: false, getAttribute: (a) => (a === 'data-sub-limit-hours' ? 'zai' : null) };
  const nodes = [statusEl, toggleEl, hoursEl];
  const sandbox = {
    providerConfigs: [{ name: 'zai', subscriptionLimit: { enabled: true, windowHours: 5 } }],
    document: {
      querySelectorAll: () => nodes,
      getElementById: () => null
    },
    fetch: async () => ({ ok: false, status: 500, json: async () => ({ error: 'disk full' }) })
  };
  vm.createContext(sandbox);
  vm.runInContext(snippet, sandbox);

  // Invalid hours rejected cleanly without coercing to 5 and calling fetch
  let fetchCalled = false;
  sandbox.fetch = async () => { fetchCalled = true; return { ok: true, json: async () => ({}) }; };
  await sandbox.saveProviderSubscriptionLimit('zai', true, '999');
  assert.equal(fetchCalled, false, 'out-of-range hours must not submit silently');
  assert.match(statusEl.innerText, /0\.25/);
  assert.equal(hoursEl.value, '5');

  // Failed PUT rolls back checkbox and hours input to previous persisted state
  sandbox.fetch = async () => ({ ok: false, status: 500, json: async () => ({ error: 'disk full' }) });
  toggleEl.checked = false;
  hoursEl.value = '8';
  await sandbox.saveProviderSubscriptionLimit('zai', false, '8');
  assert.equal(toggleEl.checked, true, 'failed PUT must roll back toggle');
  assert.equal(hoursEl.value, '5', 'failed PUT must roll back hours');
  assert.match(statusEl.innerText, /disk full/i);
});
