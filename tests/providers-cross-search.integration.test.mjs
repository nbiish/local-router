import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const port = String(18000 + Math.floor(Math.random() * 1000));
const baseUrl = `http://127.0.0.1:${port}`;

let serverProcess;
let connectedUpstream;
let disconnectedUpstream;
let serverLogs = '';
let skipReason = '';
let testHome = '';
let proxyEnv = {};

let connectedModels = [
  { id: 'alpha-live-v1', object: 'model' },
  { id: 'legacy-live-v0', object: 'model' }
];
let connectedFailStatus = 0;
let connectedHits = 0;
let disconnectedHits = 0;

// Two built-in static-key providers that use the generic OpenAI /models loader.
const CONNECTED_PROVIDER = { name: 'zenmux', keyEnvVar: 'ZENMUX_API_KEY' };
const DISCONNECTED_PROVIDER = { name: 'nebius', keyEnvVar: 'NEBIUS_API_KEY' };

function providerBaseUrlEnvVar(providerName) {
  return `LOCAL_ROUTER_PROVIDER_${providerName.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_BASE_URL`;
}

function stripForeignProviderKeys(env, keepKeyEnvVars = []) {
  const keep = new Set(keepKeyEnvVars);
  const cleaned = { ...env };
  for (const key of Object.keys(cleaned)) {
    if (/_API_KEY$/.test(key) && !keep.has(key)) {
      delete cleaned[key];
    }
  }
  return cleaned;
}

async function startMockServer(handler) {
  const server = createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  return { server, baseUrl: `http://127.0.0.1:${address.port}/v1` };
}

async function waitForServerReady() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (serverProcess?.exitCode !== null) {
      throw new Error(`Server exited before becoming ready.\nLogs:\n${serverLogs}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/version`);
      if (res.ok) return;
    } catch {
      // Keep polling until ready.
    }
    await delay(100);
  }
  throw new Error(`Server failed to start on ${baseUrl}\nLogs:\n${serverLogs}`);
}

async function requestJson(path, options) {
  const response = await fetch(`${baseUrl}${path}`, options);
  const text = await response.text();
  return { response, body: text ? JSON.parse(text) : null };
}

test.before(async () => {
  try {
    const conn = await startMockServer((req, res) => {
      if (req.method === 'GET' && req.url === '/v1/models') {
        connectedHits += 1;
        if (connectedFailStatus > 0) {
          res.writeHead(connectedFailStatus, { 'Content-Type': 'application/json', Connection: 'close' });
          res.end(JSON.stringify({ error: 'simulated upstream outage' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(JSON.stringify({ object: 'list', data: connectedModels }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end(JSON.stringify({ error: 'not found' }));
    });
    connectedUpstream = conn.server;

    const disc = await startMockServer((req, res) => {
      if (req.method === 'GET' && req.url === '/v1/models') {
        disconnectedHits += 1;
        res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(JSON.stringify({
          object: 'list',
          data: [{ id: 'should-not-be-queried', object: 'model' }]
        }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end(JSON.stringify({ error: 'not found' }));
    });
    disconnectedUpstream = disc.server;

    testHome = mkdtempSync(join(tmpdir(), 'local-router-cross-search-'));
    proxyEnv = {
      ...stripForeignProviderKeys(process.env, []),
      HOME: testHome,
      USERPROFILE: testHome,
      LOCAL_ROUTER_CONFIG_DIR: join(testHome, '.config', 'local-router'),
      LOCAL_ROUTER_SKIP_OLLAMA_ENSURE: 'true',
      LOCAL_ROUTER_SKIP_PQC_LOAD: 'true',
      LOCAL_ROUTER_AUTO_REGISTER_LOCAL_BACKENDS: 'false',
      PORT: port,
      [CONNECTED_PROVIDER.keyEnvVar]: 'sk-test-connected-provider',
      [providerBaseUrlEnvVar(CONNECTED_PROVIDER.name)]: conn.baseUrl,
      [providerBaseUrlEnvVar(DISCONNECTED_PROVIDER.name)]: disc.baseUrl
    };

    serverProcess = spawn(process.execPath, ['build/index.js'], {
      cwd: process.cwd(),
      env: proxyEnv,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    serverProcess.stdout.on('data', (chunk) => { serverLogs += chunk.toString(); });
    serverProcess.stderr.on('data', (chunk) => { serverLogs += chunk.toString(); });

    await waitForServerReady();
  } catch (error) {
    if (error && (error.code === 'EPERM' || error.code === 'EACCES')) {
      skipReason = `Local loopback binding is disabled in this environment (${error.code}).`;
      return;
    }
    throw error;
  }
});

test.after(async () => {
  if (serverProcess && serverProcess.exitCode === null && !serverProcess.killed) {
    const exitPromise = once(serverProcess, 'exit').catch(() => undefined);
    serverProcess.kill('SIGTERM');
    await Promise.race([exitPromise, delay(3000, undefined, { ref: false })]);
    if (serverProcess.exitCode === null) {
      serverProcess.kill('SIGKILL');
      await Promise.race([exitPromise, delay(2000, undefined, { ref: false })]);
    }
  }
  if (connectedUpstream) {
    connectedUpstream.closeAllConnections?.();
    await new Promise((resolve) => connectedUpstream.close(resolve));
  }
  if (disconnectedUpstream) {
    disconnectedUpstream.closeAllConnections?.();
    await new Promise((resolve) => disconnectedUpstream.close(resolve));
  }
  if (testHome) {
    rmSync(testHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('POST /api/refresh-endpoint-models connectedOnly refreshes connected live models, skips disconnected providers, and preserves curation & cache on failure', async (t) => {
  if (skipReason) {
    t.skip(skipReason);
    return;
  }

  // Validation rejects non-boolean connectedOnly.
  const invalid = await requestJson('/api/refresh-endpoint-models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ connectedOnly: 'yes' })
  });
  assert.equal(invalid.response.status, 400);

  connectedHits = 0;
  disconnectedHits = 0;

  // 1) Initial connectedOnly refresh discovers live models for the connected provider only.
  const firstRefresh = await requestJson('/api/refresh-endpoint-models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ connectedOnly: true })
  });
  assert.equal(firstRefresh.response.status, 200);
  assert.equal(firstRefresh.body?.success, true);
  assert.equal(firstRefresh.body?.connectedOnly, true);
  assert.equal(firstRefresh.body?.preservedSelection, true);
  assert.equal(firstRefresh.body?.deselectedCount, 0);
  assert.ok(connectedHits >= 1, 'Connected provider /models must be queried');
  assert.equal(disconnectedHits, 0, 'Disconnected provider /models must NOT be queried when connectedOnly=true');
  assert.ok(firstRefresh.body?.refreshedProviders?.includes(CONNECTED_PROVIDER.name));
  assert.ok(firstRefresh.body?.liveProviders?.includes(CONNECTED_PROVIDER.name));
  assert.ok(!firstRefresh.body?.refreshedProviders?.includes(DISCONNECTED_PROVIDER.name));
  assert.deepEqual(firstRefresh.body?.failedProviders, []);

  const catalogAfterFirst = await requestJson('/api/model-curation');
  const zenmuxGroup1 = (catalogAfterFirst.body?.data || []).find((g) => g.provider === CONNECTED_PROVIDER.name);
  assert.ok(zenmuxGroup1, 'Connected provider group must exist in curation catalog');
  assert.ok(zenmuxGroup1.models.some((m) => m.model === 'alpha-live-v1'));
  assert.ok(zenmuxGroup1.models.some((m) => m.model === 'legacy-live-v0'));

  // 2) Curate alpha-live-v1, then mutate live upstream models (add beta-fresh-v2, remove legacy-live-v0).
  const curateRes = await requestJson('/api/model-curation', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      enabled: true,
      selectedKeys: [`${CONNECTED_PROVIDER.name}::alpha-live-v1`],
      force: true
    })
  });
  assert.equal(curateRes.response.status, 200);

  connectedModels = [
    { id: 'alpha-live-v1', object: 'model' },
    { id: 'beta-fresh-v2', object: 'model' }
  ];

  const secondRefresh = await requestJson('/api/refresh-endpoint-models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ connectedOnly: true })
  });
  assert.equal(secondRefresh.response.status, 200);
  assert.equal(secondRefresh.body?.preservedSelection, true);
  assert.equal(secondRefresh.body?.deselectedCount, 0);
  assert.equal(disconnectedHits, 0, 'Disconnected provider still skipped');

  const catalogAfterSecond = await requestJson('/api/model-curation');
  assert.ok(
    (catalogAfterSecond.body?.selectedKeys || []).includes(`${CONNECTED_PROVIDER.name}::alpha-live-v1`),
    'Search refresh must preserve existing curated selection'
  );
  const zenmuxGroup2 = (catalogAfterSecond.body?.data || []).find((g) => g.provider === CONNECTED_PROVIDER.name);
  assert.ok(zenmuxGroup2.models.some((m) => m.model === 'beta-fresh-v2'), 'Newly added live model must appear');
  assert.ok(!zenmuxGroup2.models.some((m) => m.model === 'legacy-live-v0'), 'Retired live-only model must disappear');

  // 3) Transient upstream outage preserves previously cached live models and reports failure cleanly.
  connectedFailStatus = 502;
  const failedRefresh = await requestJson('/api/refresh-endpoint-models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ connectedOnly: true })
  });
  assert.equal(failedRefresh.response.status, 200);
  assert.ok(
    failedRefresh.body?.failedProviders?.includes(CONNECTED_PROVIDER.name),
    'Outage provider must be reported in failedProviders'
  );
  const catalogAfterOutage = await requestJson('/api/model-curation');
  const zenmuxGroup3 = (catalogAfterOutage.body?.data || []).find((g) => g.provider === CONNECTED_PROVIDER.name);
  assert.ok(
    zenmuxGroup3.models.some((m) => m.model === 'beta-fresh-v2'),
    'Previously cached live model must not be wiped during transient upstream failure'
  );
  connectedFailStatus = 0;
});

test('/config/providers renders cross-provider search UI and refresh-on-search client flow', async (t) => {
  if (skipReason) {
    t.skip(skipReason);
    return;
  }

  const res = await fetch(`${baseUrl}/config/providers`);
  assert.equal(res.status, 200);
  const html = await res.text();

  assert.match(html, /id="catalogSearchForm"/);
  assert.match(html, /id="catalogSearch"/);
  assert.match(html, /id="catalogSearchBtn"/);
  assert.match(html, /id="catalogSearchClearBtn"/);
  assert.match(html, /id="catalogSearchStatus"/);
  assert.match(html, /searchAllProviderModels\(\)/);

  // Extract inline script blocks and exercise the cross-provider search & refresh helper.
  const scripts = [];
  const scriptRegex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = scriptRegex.exec(html)) !== null) {
    scripts.push(m[1]);
  }
  assert.ok(scripts.length >= 3, 'Expected layout scripts to be present');

  const fetchCalls = [];
  const makeEl = (id, init = {}) => {
    const attrs = new Map();
    return {
      id,
      value: init.value || '',
      innerText: '',
      innerHTML: '',
      disabled: false,
      style: {},
      classList: { add() {}, remove() {}, toggle() {} },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      focus() {}
    };
  };

  const elements = {
    catalogSearch: makeEl('catalogSearch', { value: 'zenmux beta' }),
    catalogSearchBtn: makeEl('catalogSearchBtn'),
    catalogSearchClearBtn: makeEl('catalogSearchClearBtn'),
    catalogSearchStatus: makeEl('catalogSearchStatus'),
    catalogCount: makeEl('catalogCount'),
    curationStatus: makeEl('curationStatus'),
    curationControls: makeEl('curationControls'),
    catalog: makeEl('catalog'),
    message: makeEl('message'),
    providerSelect: makeEl('providerSelect'),
    providerEnvVar: makeEl('providerEnvVar'),
    providerModelList: makeEl('providerModelList')
  };

  const sandbox = {
    window: { scrollTo() {}, location: { pathname: '/config/providers', search: '' } },
    document: {
      documentElement: { style: { setProperty() {} }, dataset: {} },
      getElementById: (id) => elements[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    fetch: async (url, opts) => {
      fetchCalls.push({ url, opts });
      if (url === '/api/refresh-endpoint-models') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            count: 2,
            preservedSelection: true,
            connectedOnly: true,
            refreshedProviders: ['zenmux', 'ollama'],
            liveProviders: ['zenmux'],
            failedProviders: []
          })
        };
      }
      if (url === '/v1/models') {
        return { ok: true, status: 200, json: async () => ({ data: [] }) };
      }
      if (url === '/api/model-curation') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            curationEnabled: true,
            selectedKeys: [],
            archivedKeys: [],
            data: [
              {
                provider: 'zenmux',
                models: [{ id: 'zenmux/beta-fresh-v2', model: 'beta-fresh-v2', display: 'Beta Fresh v2' }]
              }
            ]
          })
        };
      }
      return { ok: true, status: 200, json: async () => ({ data: [] }) };
    },
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    console,
    URLSearchParams,
    Map,
    Set
  };

  vm.createContext(sandbox);
  // Evaluate script blocks (skip final OAuth IIFE errors safely by stubbing).
  for (const script of scripts) {
    vm.runInContext(script, sandbox);
  }

  // Test multi-token cross-provider matching helpers directly.
  const hay = sandbox.rowSearchText(
    { id: 'openrouter/anthropic/claude-3.5-sonnet', display: 'Claude 3.5 Sonnet', model: 'anthropic/claude-3.5-sonnet' },
    'openrouter'
  );
  assert.equal(sandbox.matchesSearchTokens(hay, sandbox.parseSearchTokens('openrouter claude sonnet')), true);
  assert.equal(sandbox.matchesSearchTokens(hay, sandbox.parseSearchTokens('zenmux claude')), false);

  // Trigger clicking Search and verify it calls POST /api/refresh-endpoint-models with { connectedOnly: true }.
  fetchCalls.length = 0;
  await sandbox.searchAllProviderModels();

  const refreshCall = fetchCalls.find((c) => c.url === '/api/refresh-endpoint-models');
  assert.ok(refreshCall, 'Clicking Search must call POST /api/refresh-endpoint-models');
  assert.equal(refreshCall.opts?.method, 'POST');
  assert.deepEqual(JSON.parse(refreshCall.opts?.body || '{}'), { connectedOnly: true });
  assert.equal(elements.catalogSearchBtn.disabled, false, 'Search button must re-enable after completion');
  assert.match(elements.catalogSearchStatus.innerText, /refreshed 2 connected providers \(1 live\)/);
  assert.match(elements.catalogSearchStatus.innerText, /zenmux beta/);
});
