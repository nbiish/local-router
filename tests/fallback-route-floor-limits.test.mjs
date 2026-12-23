import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const port = String(26000 + Math.floor(Math.random() * 500));
const baseUrl = `http://127.0.0.1:${port}`;

let serverProcess;
let upstreamServer;
let testHome = '';
let serverLogs = '';
let skipReason = '';
let selectedProvider;

// Dynamic upstream behaviour per upstream model id for live failover tests.
const upstreamBehavior = new Map();

const { PROVIDER_REGISTRY } = await import('../build/provider-registry.js');

function firstProviderSummary() {
  const first = PROVIDER_REGISTRY[0];
  if (!first) throw new Error('Expected at least one provider in the registry');
  return { name: first.name, keyEnvVar: first.keyEnvVar };
}

function providerBaseUrlEnvVar(providerName) {
  return `LOCAL_ROUTER_PROVIDER_${providerName.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_BASE_URL`;
}

function stripForeignProviderKeys(env, keepKeyEnvVars = []) {
  const keep = new Set(keepKeyEnvVars);
  const cleaned = { ...env };
  for (const key of Object.keys(cleaned)) {
    if (/^[A-Z0-9_]+_API_KEY$/.test(key) && !keep.has(key)) {
      delete cleaned[key];
    }
  }
  return cleaned;
}

async function startFakeUpstream() {
  upstreamServer = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk.toString(); });
      req.on('end', () => {
        let parsed = {};
        try { parsed = JSON.parse(raw); } catch { /* ignore */ }
        const model = String(parsed.model || '');
        const rule = upstreamBehavior.get(model);
        if (rule && rule.status && rule.status >= 400) {
          res.writeHead(rule.status, {
            'Content-Type': 'application/json',
            ...(rule.headers || {})
          });
          res.end(JSON.stringify(rule.body || { error: { message: rule.message || 'upstream error' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          id: `chatcmpl-${model}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model,
          choices: [{ index: 0, message: { role: 'assistant', content: `answered-by:${model}` }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 }
        }));
      });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });

  await new Promise((resolve, reject) => {
    upstreamServer.once('error', reject);
    upstreamServer.listen(0, '127.0.0.1', resolve);
  });

  const address = upstreamServer.address();
  if (!address || typeof address === 'string') {
    throw new Error('Expected fake upstream to listen on a TCP port');
  }
  return `http://127.0.0.1:${address.port}/v1`;
}

async function waitForServerReady() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (serverProcess?.exitCode !== null) {
      throw new Error(`Server exited before becoming ready.\nLogs:\n${serverLogs}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/version`);
      if (response.ok) return;
    } catch {
      // Keep polling until server is ready.
    }
    await delay(100);
  }
  throw new Error(`Server failed to start on ${baseUrl}\nLogs:\n${serverLogs}`);
}

async function requestJson(pathname, options) {
  const response = await fetch(`${baseUrl}${pathname}`, options);
  const text = await response.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { parseError: true, raw: text };
    }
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

test.before(async () => {
  if (process.env.CODEX_SANDBOX_NETWORK_DISABLED === '1') {
    skipReason = 'Sandbox network is disabled; run integration tests in a normal local shell.';
    return;
  }

  selectedProvider = firstProviderSummary();
  const upstreamBaseUrl = await startFakeUpstream();
  testHome = mkdtempSync(join(tmpdir(), 'local-router-serving-config-test-'));
  const proxyEnv = {
    ...stripForeignProviderKeys(process.env, [`LOCALROUTER_${selectedProvider.keyEnvVar}`]),
    HOME: testHome,
    USERPROFILE: testHome,
    PORT: port,
    LOCAL_ROUTER_SKIP_PQC_LOAD: 'true',
    LOCAL_ROUTER_SKIP_OLLAMA_ENSURE: 'true',
    LOCAL_ROUTER_FALLBACK_BASE_RETRY_SECONDS: '0',
    LOCAL_ROUTER_DEV: 'true',
    [`LOCALROUTER_${selectedProvider.keyEnvVar}`]: 'serving-config-test-provider-key',
    [providerBaseUrlEnvVar(selectedProvider.name)]: upstreamBaseUrl
  };

  serverProcess = spawn(process.execPath, ['build/index.js'], {
    cwd: process.cwd(),
    env: proxyEnv,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  serverProcess.stdout.on('data', (chunk) => { serverLogs += chunk.toString(); });
  serverProcess.stderr.on('data', (chunk) => { serverLogs += chunk.toString(); });

  try {
    await waitForServerReady();
  } catch (error) {
    if (/EPERM: operation not permitted/.test(serverLogs)) {
      skipReason = 'Sandbox blocks local socket listen (EPERM); run this integration test outside sandbox.';
      return;
    }
    throw error;
  }
});

test.after(async () => {
  if (serverProcess && !serverProcess.killed && serverProcess.exitCode === null) {
    serverProcess.kill('SIGTERM');
    await once(serverProcess, 'exit').catch(() => undefined);
  }
  if (upstreamServer) {
    await new Promise((resolve) => upstreamServer.close(resolve));
  }
  if (testHome) {
    rmSync(testHome, { recursive: true, force: true });
  }
});

async function addMember(entry) {
  const { response, body } = await postJson(
    `/api/provider-models/${selectedProvider.name}/models`,
    entry
  );
  assert.equal(response.status, 200, `adding member failed: ${JSON.stringify(body)}`);
}

async function createRoute(routeId, members, disabledModels) {
  const payload = { id: routeId, models: members };
  if (disabledModels) payload.disabledModels = disabledModels;
  const { response, body } = await postJson('/api/fallback-models', payload);
  assert.equal(response.status, 200, `creating route failed: ${JSON.stringify(body)}`);
}

async function presentedEntry(routeId) {
  const { body: models } = await requestJson('/v1/models');
  const entry = (models.data || []).find((model) => model.id === `local-router/${routeId}`);
  assert.ok(entry, `expected local-router/${routeId} in /v1/models`);
  return entry;
}

test('a fallback route advertises the currently serving model config across all wire surfaces (not the chain minimum)', async (t) => {
  if (skipReason) return t.skip(skipReason);

  await addMember({ model: 'hy4-flash-free', id: 'srv-hy4-1m', contextLength: 1048576, outputTokens: 65536, supportsTools: true, supportsImages: true });
  await addMember({ model: 'small-64k', id: 'srv-small-64k', contextLength: 64000, outputTokens: 4096, supportsTools: true, supportsImages: false });
  await createRoute('serving-primary', ['srv-hy4-1m', 'srv-small-64k']);

  // 1. /v1/models list
  const entry = await presentedEntry('serving-primary');
  assert.equal(entry.context_length, 1048576, 'advertised context must match the currently serving 1M model, not the 64K floor');
  assert.equal(entry.max_input_tokens, 1048576, 'max_input_tokens must match the currently serving model');
  assert.equal(entry.max_output_tokens, 65536, 'max_output_tokens must match the currently serving model');
  assert.equal(entry.serving_model?.id, 'srv-hy4-1m');
  assert.equal(entry.serving_model?.context_length, 1048576);
  assert.equal(entry.serving_model?.max_output_tokens, 65536);
  assert.equal(entry.serving_model?.source, 'first_runnable');

  // 2. Single-model OpenAI endpoint: GET /v1/models/local-router/serving-primary
  const { response: singleRes, body: single } = await requestJson('/v1/models/local-router/serving-primary');
  assert.equal(singleRes.status, 200);
  assert.equal(single.id, 'local-router/serving-primary');
  assert.equal(single.context_length, 1048576);
  assert.equal(single.max_output_tokens, 65536);
  assert.equal(single.serving_model?.id, 'srv-hy4-1m');

  const { response: missingRes, body: missing } = await requestJson('/v1/models/local-router/does-not-exist');
  assert.equal(missingRes.status, 404);
  assert.equal(missing.error?.code, 'model_not_found');

  // 3. Ollama /api/tags
  const { body: tags } = await requestJson('/api/tags');
  const tag = (tags.models || []).find((model) => model.name === 'local-router/serving-primary');
  assert.ok(tag, 'expected the route on /api/tags');
  assert.equal(tag.context_length, 1048576);
  assert.equal(tag.max_output_tokens, 65536);
  assert.equal(tag.details.context_length, 1048576);
  assert.equal(tag.serving_model?.id, 'srv-hy4-1m');

  // 4. Ollama /api/show
  const { body: show } = await postJson('/api/show', { model: 'local-router/serving-primary' });
  assert.equal(show.details.context_length, 1048576);
  assert.equal(show.model_info.context_length, 1048576);
  assert.equal(show.model_info['local-router.context_length'], 1048576);
  assert.equal(show.model_info.max_output_tokens, 65536);
  assert.equal(show.model_info['local-router.serving_model'], 'srv-hy4-1m');
  assert.equal(show.local_router_chain?.serving?.id, 'srv-hy4-1m');
  assert.equal(show.local_router_chain?.members?.[0]?.serving, true);
  assert.equal(show.local_router_chain?.members?.[1]?.serving, false);

  // 5. /api/fallback-models
  const { body: fbList } = await requestJson('/api/fallback-models');
  const fbEntry = (fbList.data || []).find((r) => r.routeId === 'serving-primary');
  assert.ok(fbEntry, 'expected route in /api/fallback-models');
  assert.equal(fbEntry.contextLength, 1048576);
  assert.equal(fbEntry.outputTokens, 65536);
  assert.equal(fbEntry.servingModel?.id, 'srv-hy4-1m');
  assert.equal(fbEntry.chainDetails?.[0]?.serving, true);
  assert.equal(fbEntry.chainDetails?.[1]?.serving, false);
});

test('failover dynamically switches advertised model config and emits serving headers, then restores after cooldown', async (t) => {
  if (skipReason) return t.skip(skipReason);

  await addMember({ model: 'failover-head', id: 'srv-head-64k', contextLength: 64000, outputTokens: 4096, supportsTools: true, supportsImages: false });
  await addMember({ model: 'failover-hy4', id: 'srv-hy4-failover', contextLength: 1000000, outputTokens: 131072, supportsTools: true, supportsImages: true });
  await createRoute('serving-failover', ['srv-head-64k', 'srv-hy4-failover']);

  // Before any call, step #1 is the active serving model (64K / 4K).
  const initial = await presentedEntry('serving-failover');
  assert.equal(initial.context_length, 64000);
  assert.equal(initial.max_output_tokens, 4096);
  assert.equal(initial.serving_model?.id, 'srv-head-64k');
  assert.equal(initial.serving_model?.source, 'first_runnable');

  // Force step #1 to rate-limit with a short 2s Retry-After so it enters health quarantine
  // and failover routes to srv-hy4-failover (1M / 131K).
  upstreamBehavior.set('failover-head', {
    status: 429,
    headers: { 'Retry-After': '2' },
    body: { error: { message: 'rate limit exceeded' } }
  });
  upstreamBehavior.delete('failover-hy4');

  const chatRes = await postJson('/v1/chat/completions', {
    model: 'local-router/serving-failover',
    messages: [{ role: 'user', content: 'hello' }],
    stream: false
  });
  assert.equal(chatRes.response.status, 200, `expected failover 200, got: ${chatRes.text}`);
  assert.equal(chatRes.body?.choices?.[0]?.message?.content, 'answered-by:failover-hy4');
  assert.equal(chatRes.response.headers.get('x-local-router-provider'), selectedProvider.name);
  assert.equal(chatRes.response.headers.get('x-local-router-model'), 'failover-hy4');
  assert.equal(chatRes.response.headers.get('x-local-router-served-model'), 'srv-hy4-failover');
  assert.equal(chatRes.response.headers.get('x-local-router-context-length'), '1000000');
  assert.equal(chatRes.response.headers.get('x-local-router-max-output-tokens'), '131072');

  // Immediately after failover, every model-discovery endpoint must report srv-hy4-failover's 1M config.
  const duringFailover = await presentedEntry('serving-failover');
  assert.equal(duringFailover.context_length, 1000000, 'must dynamically report 1M context of the model currently serving');
  assert.equal(duringFailover.max_input_tokens, 1000000);
  assert.equal(duringFailover.max_output_tokens, 131072);
  assert.equal(duringFailover.serving_model?.id, 'srv-hy4-failover');
  assert.equal(duringFailover.serving_model?.source, 'last_served');
  assert.ok(duringFailover.serving_model?.served_at, 'last_served must carry served_at timestamp');

  const { body: showDuring } = await postJson('/api/show', { model: 'local-router/serving-failover' });
  assert.equal(showDuring.model_info.context_length, 1000000);
  assert.equal(showDuring.model_info['local-router.serving_model'], 'srv-hy4-failover');
  assert.equal(showDuring.local_router_chain?.members?.[0]?.quarantined, true);
  assert.equal(showDuring.local_router_chain?.members?.[0]?.serving, false);
  assert.equal(showDuring.local_router_chain?.members?.[1]?.serving, true);

  // Wait for the 2s Retry-After cooldown to expire: step #1 recovers and reclaims head advertisement.
  upstreamBehavior.delete('failover-head');
  await delay(2300);

  const afterRecovery = await presentedEntry('serving-failover');
  assert.equal(afterRecovery.context_length, 64000, 'once step #1 cooldown expires, advertisement returns to step #1');
  assert.equal(afterRecovery.max_output_tokens, 4096);
  assert.equal(afterRecovery.serving_model?.id, 'srv-head-64k');
  assert.equal(afterRecovery.serving_model?.source, 'first_runnable');
});

test('disabling, re-enabling, and reordering chain members immediately moves the advertised model config', async (t) => {
  if (skipReason) return t.skip(skipReason);

  await addMember({ model: 'dyn-big', id: 'dyn-model-big', contextLength: 1048576, outputTokens: 131072, supportsTools: true, supportsImages: true });
  await addMember({ model: 'dyn-small', id: 'dyn-model-small', contextLength: 33000, outputTokens: 2048, supportsTools: false, supportsImages: false });
  await createRoute('dyn-test', ['dyn-model-big', 'dyn-model-small']);

  let entry = await presentedEntry('dyn-test');
  assert.equal(entry.context_length, 1048576, 'context follows the currently serving head member');
  assert.equal(entry.max_output_tokens, 131072, 'output follows the currently serving head member');
  assert.equal(entry.serving_model?.id, 'dyn-model-big');
  assert.equal(entry.capabilities.toolCalling, true);
  assert.equal(entry.capabilities.imageInput, true);

  // Disabling the head switches immediately to dyn-model-small.
  await createRoute('dyn-test', ['dyn-model-big', 'dyn-model-small'], ['dyn-model-big']);
  entry = await presentedEntry('dyn-test');
  assert.equal(entry.context_length, 33000);
  assert.equal(entry.max_output_tokens, 2048);
  assert.equal(entry.serving_model?.id, 'dyn-model-small');
  assert.equal(entry.capabilities.toolCalling, false, 'toolCalling must follow enabled members, not disabled ones');
  assert.equal(entry.capabilities.imageInput, false, 'imageInput must follow enabled members, not disabled ones');

  // Re-enabling brings dyn-model-big back immediately.
  await createRoute('dyn-test', ['dyn-model-big', 'dyn-model-small']);
  entry = await presentedEntry('dyn-test');
  assert.equal(entry.context_length, 1048576);
  assert.equal(entry.max_output_tokens, 131072);
  assert.equal(entry.serving_model?.id, 'dyn-model-big');
  assert.equal(entry.capabilities.toolCalling, true);
  assert.equal(entry.capabilities.imageInput, true);

  // Reordering puts dyn-model-small first — advertisement updates on the next read.
  const { response: reorderRes } = await postJson('/api/fallback-chain/reorder', {
    routeId: 'dyn-test',
    orderedIds: ['dyn-model-small', 'dyn-model-big']
  });
  assert.equal(reorderRes.status, 200);
  entry = await presentedEntry('dyn-test');
  assert.equal(entry.context_length, 33000);
  assert.equal(entry.max_output_tokens, 2048);
  assert.equal(entry.serving_model?.id, 'dyn-model-small');
  // Route capabilities stay truthful to active multimodal/tool-capable members in the chain.
  assert.equal(entry.capabilities.toolCalling, true);
  assert.equal(entry.capabilities.imageInput, true);
  assert.equal(entry.serving_model?.capabilities?.toolCalling, false);
  assert.equal(entry.serving_model?.capabilities?.imageInput, false);
});

test('unknown-only members fall back to planner defaults, while a known member after an unknown member still serves its real limits', async (t) => {
  if (skipReason) return t.skip(skipReason);

  await addMember({ model: 'unknown-1', id: 'srv-unknown-1' });
  await addMember({ model: 'unknown-2', id: 'srv-unknown-2' });
  await createRoute('serving-unknown-only', ['srv-unknown-1', 'srv-unknown-2']);
  const unknownOnly = await presentedEntry('serving-unknown-only');
  assert.equal(unknownOnly.context_length, 64000, 'default-spec members report the planner default (64000)');
  assert.equal(unknownOnly.max_output_tokens, 4096, 'default-spec members report the default output (4096)');

  // A known 1M model behind a prefix-matched uncataloged step (mirroring live chains where step #1
  // was deprecated upstream) must not collapse the route to 64K.
  await createRoute('serving-after-uncataloged', [`${selectedProvider.name}-deprecated-gone`, 'srv-hy4-1m']);
  const afterUncataloged = await presentedEntry('serving-after-uncataloged');
  assert.equal(afterUncataloged.context_length, 1048576);
  assert.equal(afterUncataloged.max_output_tokens, 65536);
  assert.equal(afterUncataloged.serving_model?.id, 'srv-hy4-1m');
});

test('Anthropic /v1/messages responses also forward x-local-router serving model headers', async (t) => {
  if (skipReason) return t.skip(skipReason);

  const res = await postJson('/v1/messages', {
    model: 'local-router/serving-primary',
    max_tokens: 32,
    messages: [{ role: 'user', content: 'ping' }]
  });
  assert.equal(res.response.status, 200, `expected 200 on /v1/messages, got: ${res.text}`);
  assert.equal(res.response.headers.get('x-local-router-served-model'), 'srv-hy4-1m');
  assert.equal(res.response.headers.get('x-local-router-context-length'), '1048576');
  assert.equal(res.response.headers.get('x-local-router-max-output-tokens'), '65536');
});
