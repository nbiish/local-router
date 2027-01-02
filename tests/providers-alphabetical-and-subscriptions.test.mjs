import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { setTimeout as delay } from 'node:timers/promises';

import { scrubbedEnv } from './test-env.mjs';

const port = String(18400 + Math.floor(Math.random() * 500));
const baseUrl = `http://127.0.0.1:${port}`;

let serverProcess = null;
let testHome = '';
let serverLogs = '';

async function waitForHealth() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (serverProcess && serverProcess.exitCode !== null) {
      throw new Error(`Server exited early (${serverProcess.exitCode}):\n${serverLogs}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // keep polling
    }
    await delay(150);
  }
  throw new Error(`Timed out waiting for server at ${baseUrl}:\n${serverLogs}`);
}

function assertStrictlyAlphabetical(items, label) {
  const sorted = [...items].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  assert.deepEqual(items, sorted, `${label} must be sorted alphabetically A-Z`);
}

test.before(async () => {
  testHome = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-alpha-providers-'));
  const cfgDir = path.join(testHome, '.config', 'local-router');
  fs.mkdirSync(cfgDir, { recursive: true });

  // Simulate an upgraded machine that already completed catalog migration v2
  // BEFORE `openai`, `antigravity`, and `cursor` were present in its cache,
  // and still has retired `github-copilot::auto:efficiency` in its cache.
  fs.writeFileSync(
    path.join(cfgDir, 'model-source-config.json'),
    JSON.stringify({
      version: 1,
      catalogMigrationVersion: 2,
      source: 'endpoints',
      filterConfigured: true,
      curationEnabled: true,
      curatedEndpointModelKeys: ['zenmux::deepseek/deepseek-v4-flash'],
      archivedModelKeys: [],
      operatorClearedProviders: []
    }, null, 2)
  );
  fs.writeFileSync(
    path.join(cfgDir, 'endpoint-models-cache.json'),
    JSON.stringify([
      {
        id: 'zenmux/deepseek/deepseek-v4-flash',
        provider: 'zenmux',
        model: 'deepseek/deepseek-v4-flash',
        display: 'deepseek/deepseek-v4-flash',
        contextLength: 1000000,
        outputTokens: 64000,
        supportsTools: true,
        supportsImages: false,
        supportsCache: false,
        supportsReasoning: false
      },
      {
        id: 'github-copilot-auto:efficiency',
        provider: 'github-copilot',
        model: 'auto:efficiency',
        display: 'auto:efficiency',
        contextLength: 200000,
        outputTokens: 64000,
        supportsTools: true,
        supportsImages: false,
        supportsCache: false,
        supportsReasoning: true
      }
    ], null, 2)
  );

  const env = {
    ...scrubbedEnv(process.env),
    HOME: testHome,
    USERPROFILE: testHome,
    LOCAL_ROUTER_CONFIG_DIR: cfgDir,
    LOCAL_ROUTER_DISABLE_PQC_SYNC: '1',
    LOCAL_ROUTER_AUTO_PULL_OLLAMA: '0',
    LOCAL_ROUTER_OLLAMA_AUTO_START: '0',
    PORT: port,
    NODE_TEST_CONTEXT: '1'
  };

  serverProcess = spawn(process.execPath, ['build/index.js'], {
    cwd: process.cwd(),
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  serverProcess.stdout.on('data', (chunk) => { serverLogs += chunk.toString('utf8'); });
  serverProcess.stderr.on('data', (chunk) => { serverLogs += chunk.toString('utf8'); });
  await waitForHealth();
});

test.after(async () => {
  if (serverProcess && serverProcess.exitCode === null) {
    serverProcess.kill('SIGTERM');
    await Promise.race([once(serverProcess, 'exit'), delay(3000)]);
    if (serverProcess.exitCode === null) serverProcess.kill('SIGKILL');
  }
  if (testHome) {
    fs.rmSync(testHome, { recursive: true, force: true });
  }
});

test('provider-configs and model-curation return providers A-Z and seed missing subscription providers unchecked', async () => {
  const configsPayload = await (await fetch(`${baseUrl}/api/provider-configs`)).json();
  const names = configsPayload.data.map((p) => p.name);
  assertStrictlyAlphabetical(names, '/api/provider-configs');

  for (const required of ['antigravity', 'cursor', 'github-copilot', 'openai']) {
    const entry = configsPayload.data.find((p) => p.name === required);
    assert.ok(entry, `/api/provider-configs must include ${required}`);
    assert.equal(entry.isOAuth, true, `${required} should be flagged isOAuth`);
    assert.ok(typeof entry.subscriptionNote === 'string' && entry.subscriptionNote.length > 0, `${required} should expose subscriptionNote`);
  }

  const copilotCfg = configsPayload.data.find((p) => p.name === 'github-copilot');
  assert.match(copilotCfg.subscriptionNote, /balanced/i);
  assert.match(copilotCfg.subscriptionNote, /--auto-tier balance/i);

  const curationPayload = await (await fetch(`${baseUrl}/api/model-curation`)).json();
  const groupNames = curationPayload.data.map((g) => g.provider);
  assertStrictlyAlphabetical(groupNames, '/api/model-curation');

  for (const required of ['antigravity', 'cursor', 'github-copilot', 'openai']) {
    const group = curationPayload.data.find((g) => g.provider === required);
    assert.ok(group && group.models.length > 0, `/api/model-curation must seed missing provider ${required}`);
  }

  // Retired auto:efficiency was pruned from uncurated cache; balanced auto entries exist.
  const copGroup = curationPayload.data.find((g) => g.provider === 'github-copilot');
  const copModelIds = copGroup.models.map((m) => m.model);
  assert.ok(copModelIds.includes('auto'), 'github-copilot must expose auto');
  assert.ok(copModelIds.includes('auto:balance'), 'github-copilot must expose auto:balance');
  assert.ok(!copModelIds.includes('auto:efficiency'), 'retired auto:efficiency must be pruned');

  // Existing curation selection must remain untouched (newly seeded providers stay UNCHECKED).
  assert.deepEqual(curationPayload.selectedKeys, ['zenmux::deepseek/deepseek-v4-flash']);
});

test('/api/subscription-usage lists antigravity, cursor, github-copilot (balanced), and openai in A-Z order', async () => {
  const payload = await (await fetch(`${baseUrl}/api/subscription-usage`)).json();
  assert.equal(payload.success, true);
  assert.deepEqual(
    Object.keys(payload.providers),
    ['antigravity', 'cursor', 'github-copilot', 'openai']
  );

  const cop = payload.providers['github-copilot'];
  assert.equal(cop.defaultAutoTier, 'balance');
  assert.deepEqual(cop.autoTiers, ['balance', 'intelligence']);
  assert.match(cop.tierRestrictionNote, /balanced/i);

  const oai = payload.providers.openai;
  assert.ok(oai && typeof oai.tierRestrictionNote === 'string');
});

test('/config/providers SSR + client catalog renders A-Z providers, keeps 0-model groups visible, and escapes subscription notes', async () => {
  const html = await (await fetch(`${baseUrl}/config/providers`)).text();

  // OAuth cards SSR order: antigravity -> cursor -> github-copilot -> openai
  const oauthSectionStart = html.indexOf('id="oauthProviderList"');
  assert.ok(oauthSectionStart > 0);
  const oauthSlice = html.slice(oauthSectionStart, oauthSectionStart + 4000);
  const posAgy = oauthSlice.indexOf('data-oauth-login="antigravity"');
  const posCur = oauthSlice.indexOf('data-oauth-login="cursor"');
  const posCop = oauthSlice.indexOf('data-oauth-login="github-copilot"');
  const posOai = oauthSlice.indexOf('data-oauth-login="openai"');
  assert.ok(posAgy > 0 && posCur > posAgy && posCop > posCur && posOai > posCop, 'OAuth cards must render in alphabetical order');

  // Execute all inline scripts in browser order inside one VM context, then
  // verify renderCurationCatalog keeps 0-model groups visible and sorts A-Z.
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length > 0);

  const catalogEl = {
    innerHTML: '',
    scrollTop: 0,
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const catalogCountEl = { innerText: '' };
  const sandbox = {
    window: { scrollTo() {}, location: { pathname: '/config/providers', search: '' } },
    document: {
      documentElement: { style: { setProperty() {} }, dataset: {} },
      getElementById: (id) => (id === 'catalog' ? catalogEl : id === 'catalogCount' ? catalogCountEl : null),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) }),
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    console,
    URLSearchParams,
    Map,
    Set
  };

  const ctx = vm.createContext(sandbox);
  for (const script of scripts) {
    vm.runInContext(script, ctx);
  }
  vm.runInContext(`
    providerConfigs = [
      { name: 'openai', isOAuth: true, configured: false, configuredSource: 'none', keyEnvVar: 'OPENAI_API_KEY', subscriptionNote: 'OpenAI <script>note</script>' },
      { name: 'antigravity', isOAuth: true, configured: true, configuredSource: 'cli', keyEnvVar: 'ANTIGRAVITY_API_KEY', subscriptionNote: 'Antigravity CLI note' },
      { name: 'github-copilot', isOAuth: true, configured: true, configuredSource: 'cli', keyEnvVar: 'GITHUB_COPILOT_API_KEY', subscriptionNote: 'Copilot balanced auto only (--auto-tier balance)' },
      { name: 'cursor', isOAuth: true, configured: false, configuredSource: 'none', keyEnvVar: 'CURSOR_API_KEY', subscriptionNote: 'Cursor auto note' }
    ];
    curationCatalogData = [
      { provider: 'openai', models: [] },
      { provider: 'github-copilot', models: [{ id: 'github-copilot-auto', model: 'auto', display: 'auto' }] },
      { provider: 'cursor', models: [] },
      { provider: 'antigravity', models: [{ id: 'antigravity-gemini-4-neon-high', model: 'gemini-4-neon-high', display: 'Gemini Neon' }] }
    ];
    renderCurationCatalog();
  `, ctx);

  const rendered = catalogEl.innerHTML;
  const idxAgy = rendered.indexOf('data-provider="antigravity"');
  const idxCur = rendered.indexOf('data-provider="cursor"');
  const idxCop = rendered.indexOf('data-provider="github-copilot"');
  const idxOai = rendered.indexOf('data-provider="openai"');
  assert.ok(idxAgy >= 0 && idxCur > idxAgy && idxCop > idxCur && idxOai > idxCop, 'Rendered #catalog must include empty groups and sort A-Z');
  assert.ok(rendered.includes('CLI signed in'), 'CLI-backed subscription provider should show CLI signed in pill');
  assert.ok(rendered.includes('Not signed in'), 'Unconfigured OAuth provider should show Not signed in pill');
  assert.ok(rendered.includes('Copilot balanced auto only (--auto-tier balance)'), 'Copilot note must render');
  assert.ok(rendered.includes('OpenAI &lt;script&gt;note&lt;/script&gt;'), 'Subscription notes must be HTML-escaped');
  assert.ok(!rendered.includes('<script>note</script>'), 'Unescaped HTML must never appear in #catalog');
});

test('/api/provider-subscription-limits toggles subscription limits and reset hours, persists to router-settings.json, and validates bounds', async () => {
  // 1. Initial GET returns effective map with built-in subscription defaults
  const getRes = await fetch(`${baseUrl}/api/provider-subscription-limits`);
  assert.equal(getRes.status, 200);
  const initial = await getRes.json();
  assert.equal(initial.ok, true);
  assert.equal(initial.effective.zai.enabled, true);
  assert.equal(initial.effective.zai.windowHours, 5);
  assert.equal(initial.effective.cursor.enabled, false);

  // 2. PUT enables a 6-hour subscription limit on cursor and persists it
  const putRes = await fetch(`${baseUrl}/api/provider-subscription-limits/cursor`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true, windowHours: 6 })
  });
  assert.equal(putRes.status, 200);
  const putBody = await putRes.json();
  assert.equal(putBody.ok, true);
  assert.equal(putBody.subscriptionLimit.enabled, true);
  assert.equal(putBody.subscriptionLimit.windowHours, 6);
  assert.equal(putBody.subscriptionLimit.isOverride, true);

  // 3. Reflected in /api/provider-configs
  const configsRes = await fetch(`${baseUrl}/api/provider-configs`);
  const configs = await configsRes.json();
  const cursorCfg = configs.data.find((p) => p.name === 'cursor');
  assert.ok(cursorCfg?.subscriptionLimit);
  assert.equal(cursorCfg.subscriptionLimit.enabled, true);
  assert.equal(cursorCfg.subscriptionLimit.windowHours, 6);

  // 4. Rejects out-of-range windowHours and unknown providers
  const badHours = await fetch(`${baseUrl}/api/provider-subscription-limits/cursor`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true, windowHours: 0 })
  });
  assert.equal(badHours.status, 400);

  const badProv = await fetch(`${baseUrl}/api/provider-subscription-limits/no-such-provider`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true, windowHours: 5 })
  });
  assert.equal(badProv.status, 404);

  // 5. DELETE resets override back to built-in default
  const delRes = await fetch(`${baseUrl}/api/provider-subscription-limits/cursor`, { method: 'DELETE' });
  assert.equal(delRes.status, 200);
  const delBody = await delRes.json();
  assert.equal(delBody.subscriptionLimit.enabled, false);
  assert.equal(delBody.subscriptionLimit.isOverride, false);
});
