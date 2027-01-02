import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { scrubbedEnv } from './test-env.mjs';

const routerPort = String(28600 + Math.floor(Math.random() * 400));
const baseUrl = `http://127.0.0.1:${routerPort}`;

let mockServer;
let mockPort = 0;
let serverProcess;
let testHome = '';
let serverLogs = '';

// Observed upstream requests captured by our local mock HTTP server
const upstreamCalls = [];

function startMockUpstream() {
  return new Promise((resolve) => {
    mockServer = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        let parsed = {};
        try { parsed = JSON.parse(rawBody); } catch { /* ignore */ }
        upstreamCalls.push({ url: req.url, method: req.method, body: parsed, rawBody });

        if (req.url === '/v1/models') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            data: [
              { id: 'dialless-fast', object: 'model', context_length: 1000000, max_output_tokens: 65536 },
              { id: 'dialless-backup', object: 'model', context_length: 1000000, max_output_tokens: 65536 }
            ]
          }));
          return;
        }

        const model = String(parsed.model || '');

        // Simulated permanent invalid model ID (OpenRouter 400 shape)
        if (model === 'muse-ember-1.1-free') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: {
              message: 'muse-ember-1.1-free is not a valid model ID',
              code: 400,
              metadata: { user_id: 'user_test_should_be_scrubbed_12345' }
            }
          }));
          return;
        }

        // Simulated Z.AI glm-5.4 enforcing always-on thinking (rejects none/disabled with code 1210)
        if (model === 'glm-5.4') {
          if (parsed.reasoning_effort === 'none' || parsed.enable_thinking === false || parsed.thinking?.type === 'disabled') {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              error: {
                code: '1210',
                message: 'This model always engages in thinking and cannot be disabled; please use low, high, or max'
              }
            }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            id: 'chatcmpl-glm54',
            object: 'chat.completion',
            created: Math.floor(Date.now() / 1000),
            model: 'glm-5.4',
            choices: [{
              index: 0,
              message: { role: 'assistant', content: 'GLM54_CANARY_REPLY_OK', reasoning_content: 'thinking...' },
              finish_reason: 'stop'
            }],
            usage: { prompt_tokens: 40, completion_tokens: 18, total_tokens: 58 }
          }));
          return;
        }

        // Simulated dial-less model (Cursor / custom dial-less)
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          id: 'chatcmpl-tier2',
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: model || 'mock-model',
          choices: [{
            index: 0,
            message: { role: 'assistant', content: 'TIER2_DEGRADED_ANSWER_OK' },
            finish_reason: 'stop'
          }],
          usage: { prompt_tokens: 50, completion_tokens: 24, total_tokens: 74 }
        }));
      });
    });
    mockServer.listen(0, '127.0.0.1', () => {
      mockPort = mockServer.address().port;
      resolve();
    });
  });
}

function spawnServer() {
  const mockV1 = `http://127.0.0.1:${mockPort}/v1`;
  const child = spawn(process.execPath, ['build/index.js'], {
    cwd: process.cwd(),
    env: {
      ...scrubbedEnv(),
      HOME: testHome,
      USERPROFILE: testHome,
      LOCAL_ROUTER_CONFIG_DIR: join(testHome, '.config', 'local-router'),
      LOCAL_ROUTER_TRAJECTORY_DIR: join(testHome, '.config', 'local-router', 'trajectories'),
      PORT: routerPort,
      LOCAL_ROUTER_SKIP_PQC_LOAD: 'true',
      LOCAL_ROUTER_SKIP_OLLAMA_ENSURE: 'true',
      LOCAL_ROUTER_FALLBACK_BASE_RETRY_SECONDS: '0',
      LOCAL_ROUTER_DEV: 'true',
      LOCAL_ROUTER_PROVIDER_ZAI_BASE_URL: mockV1,
      LOCAL_ROUTER_PROVIDER_ZENMUX_BASE_URL: mockV1,
      ZAI_API_KEY: 'test-zai-key-placeholder',
      ZENMUX_API_KEY: 'test-zenmux-key-placeholder'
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
      const res = await fetch(`${baseUrl}/api/version`);
      if (res.ok) return;
    } catch {
      // keep polling
    }
    await delay(100);
  }
  throw new Error(`Server failed to start on ${baseUrl}\nLogs:\n${serverLogs}`);
}

async function reqJson(pathname, init = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, init);
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text }; }
  return { res, body, text };
}

test.before(async () => {
  testHome = mkdtempSync(join(tmpdir(), 'lr-tier2-int-'));
  await startMockUpstream();
  serverProcess = spawnServer();
  await waitForServerReady(serverProcess);

  // Configure keys via API so keyStore has active keys for zai & zenmux
  for (const [provider, apiKey] of [
    ['zai', 'test-zai-key-placeholder'],
    ['zenmux', 'test-zenmux-key-placeholder']
  ]) {
    const res = await reqJson('/api/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, apiKey })
    });
    assert.equal(res.res.status, 200, `failed to set key for ${provider}: ${res.text}`);
  }

  // Register a dial-less custom loopback provider (auto-discovers models from mock /v1/models)
  const addCustom = await reqJson('/api/providers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'mock-dialless',
      displayName: 'Mock Dial-less',
      endpoint: `http://127.0.0.1:${mockPort}/v1`,
      apiKey: 'test-dialless-key-placeholder'
    })
  });
  assert.equal(addCustom.res.status, 201, `failed to register custom provider: ${addCustom.text}`);
});

test.after(async () => {
  if (serverProcess && !serverProcess.killed && serverProcess.exitCode === null) {
    serverProcess.kill('SIGTERM');
    await once(serverProcess, 'exit').catch(() => undefined);
  }
  if (mockServer) {
    await new Promise((resolve) => mockServer.close(resolve));
  }
  if (testHome) {
    rmSync(testHome, { recursive: true, force: true });
  }
});

test('tier-2 degradedTargets execute when eligibleTargets is empty and record reasoningDialDowngraded: true + v4 telemetry', async () => {
  upstreamCalls.length = 0;

  // Chain containing ONLY a dial-less model (custom provider has dialect='none',
  // reasoningLevelCount=0). With reasoning_effort='high', eligibleTargets is []
  // and degradedTargets holds ['mock-dialless-dialless-fast'].
  const saveChain = await reqJson('/api/fallback-models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'tier2-only',
      models: ['mock-dialless/dialless-fast', 'mock-dialless/dialless-backup']
    })
  });
  assert.equal(saveChain.res.status, 200, `failed to save tier2-only chain: ${saveChain.text}`);

  const chat = await reqJson('/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Title': 'Hermes-Tier2-Test',
      'User-Agent': 'OpenAI/Python 2.54.0'
    },
    body: JSON.stringify({
      model: 'local-router/tier2-only',
      reasoning_effort: 'high',
      messages: [{ role: 'user', content: 'UNIQUE_TIER2_PROMPT_CANARY_887766 ' + 'A'.repeat(450) }]
    })
  });

  assert.equal(chat.res.status, 200, `expected tier-2 HTTP 200, got ${chat.res.status}: ${chat.text}`);
  assert.equal(chat.body?.choices?.[0]?.message?.content, 'TIER2_DEGRADED_ANSWER_OK');

  // Inspect the recorded trajectory via authenticated API
  const list = await reqJson('/api/trajectories?route=tier2-only&limit=5');
  assert.equal(list.res.status, 200);
  assert.ok(list.body.trajectories.length >= 1);
  const summary = list.body.trajectories[0];
  assert.equal(summary.client, 'Hermes-Tier2-Test', 'X-Title header overrides generic OpenAI/Python UA');
  assert.equal(summary.finishReason, 'stop');
  assert.equal(typeof summary.ttftMs, 'number');

  const detail = await reqJson(`/api/trajectories/${encodeURIComponent(summary.id)}`);
  assert.equal(detail.res.status, 200);
  const rec = detail.body;
  assert.equal(rec.schema_version, 4);
  assert.deepEqual(rec.chain.eligibleTargets, [], 'dial-capable eligibleTargets must be empty');
  assert.ok(rec.chain.degradedTargets.includes('mock-dialless/dialless-fast'), 'dial-less model must be in tier-2 degradedTargets');
  assert.equal(rec.chain.pqcBundleLoaded, true, 'built-in PQC vault persists saved provider keys automatically');
  assert.ok(rec.chain.advertisedServingModel, 'v4 chain snapshot carries advertisedServingModel');

  const answeredStage = rec.stages.find((s) => s.outcome === 'answered');
  assert.ok(answeredStage, 'must have answered tier-2 stage');
  assert.equal(answeredStage.reasoningDialDowngraded, true, 'tier-2 stage must stamp reasoningDialDowngraded: true');
  assert.equal(answeredStage.requestedLevel, 'high');
  assert.equal(answeredStage.finishReason, 'stop');
  assert.equal(typeof answeredStage.ttftMs, 'number');
  assert.equal(typeof answeredStage.tokensPerSecond, 'number');

  // Outbound spill is readable via ?part=outbound&stage=0
  const outboundPart = await reqJson(`/api/trajectories/${encodeURIComponent(summary.id)}?part=outbound&stage=0`);
  assert.equal(outboundPart.res.status, 200);
  assert.ok(outboundPart.text.includes('UNIQUE_TIER2_PROMPT_CANARY_887766'));
});

test('zai-glm-5.4 never sends none/disabled thinking upstream and records reasoningCoerced on the stage', async () => {
  upstreamCalls.length = 0;

  const chat = await reqJson('/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'zai-glm-5.4',
      reasoning_effort: 'none',
      enable_thinking: false,
      messages: [{ role: 'user', content: 'Say ok' }]
    })
  });

  assert.equal(chat.res.status, 200, `expected 200 from zai-glm-5.4, got ${chat.res.status}: ${chat.text}`);
  assert.equal(chat.body?.choices?.[0]?.message?.content, 'GLM54_CANARY_REPLY_OK');

  const glmCall = upstreamCalls.find((c) => c.body?.model === 'glm-5.4');
  assert.ok(glmCall, 'mock upstream must have received glm-5.4 call');
  assert.equal(glmCall.body.reasoning_effort, 'low', 'none must be coerced to low');
  assert.equal(glmCall.body.enable_thinking, undefined, 'enable_thinking:false must not be forwarded');

  const list = await reqJson('/api/trajectories?limit=5');
  const latest = list.body.trajectories[0];
  const detail = await reqJson(`/api/trajectories/${encodeURIComponent(latest.id)}`);
  assert.deepEqual(detail.body.stages[0].reasoningCoerced, {
    from: 'none',
    to: 'low',
    reason: 'always_on_thinking'
  });
});

test('permanent invalid-model 400 fails fast on attempt 1 without 3 retries and surfaces immediate /api/chain/recommendations', async () => {
  upstreamCalls.length = 0;

  const saveChain = await reqJson('/api/fallback-models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'failfast-chain',
      models: ['zenmux-muse-ember-1.1-free', 'zai-glm-5.4']
    })
  });
  assert.equal(saveChain.res.status, 200, `failed to save failfast-chain: ${saveChain.text}`);

  // Send 1st request: zenmux-muse-ember-1.1-free returns 400 invalid model ID.
  // Must NOT retry 3 times inside the request — only 1 upstream hit!
  const r1 = await reqJson('/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'local-router/failfast-chain',
      messages: [{ role: 'user', content: 'failfast check 1' }]
    })
  });
  assert.equal(r1.res.status, 200, `expected failover to zai-glm-5.4, got ${r1.res.status}: ${r1.text}`);
  const badCallsAfter1 = upstreamCalls.filter((c) => c.body?.model === 'muse-ember-1.1-free');
  assert.equal(badCallsAfter1.length, 1, 'permanent 400 invalid model ID must fail fast on attempt 1 (no intra-request retries)');

  // Check that user_id was scrubbed from providerErrorPreview in the trajectory
  const list1 = await reqJson('/api/trajectories?route=failfast-chain&limit=1');
  const detail1 = await reqJson(`/api/trajectories/${encodeURIComponent(list1.body.trajectories[0].id)}`);
  const failedStage = detail1.body.stages.find((s) => s.targetModel === 'zenmux-muse-ember-1.1-free' && s.outcome === 'failed');
  assert.ok(failedStage);
  assert.equal(failedStage.errorType, 'upstream_model_not_found');
  assert.equal(
    String(failedStage.providerErrorPreview || '').includes('user_test_should_be_scrubbed_12345'),
    false,
    'upstream user_id must be scrubbed from providerErrorPreview'
  );

  // Trigger 2 more permanent failures after lifting cooldown via key save
  for (let i = 0; i < 2; i += 1) {
    await reqJson('/api/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'zenmux', apiKey: 'test-zenmux-key-placeholder' })
    });
    const rn = await reqJson('/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'local-router/failfast-chain',
        messages: [{ role: 'user', content: `failfast check ${i + 2}` }]
      })
    });
    assert.equal(rn.res.status, 200);
  }

  const recs = await reqJson('/api/chain/recommendations');
  assert.equal(recs.res.status, 200);
  assert.equal(recs.body.advisoryOnly, true);
  const permRec = (recs.body.recommendations || []).find(
    (r) => r.routeId === 'failfast-chain' && r.model === 'zenmux-muse-ember-1.1-free'
  );
  assert.ok(permRec, `expected immediate permanent_model_error recommendation, got: ${recs.text}`);
  assert.equal(permRec.reason, 'permanent_model_error');
  assert.equal(permRec.action, 'disable');
  assert.equal(permRec.applied, false);

  // Removing the failing model from the chain must immediately clear its ghost recommendation
  const cleanChain = await reqJson('/api/fallback-models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'failfast-chain',
      models: ['zai-glm-5.4', 'openrouter-glm-latest-free']
    })
  });
  assert.equal(cleanChain.res.status, 200, `failed to update failfast-chain: ${cleanChain.text}`);
  const recsAfterRemove = await reqJson('/api/chain/recommendations');
  assert.equal(recsAfterRemove.res.status, 200);
  const ghostRec = (recsAfterRemove.body.recommendations || []).find(
    (r) => r.routeId === 'failfast-chain' && r.model === 'zenmux-muse-ember-1.1-free'
  );
  assert.equal(ghostRec, undefined, `removed model must not linger in recommendations, got: ${recsAfterRemove.text}`);
});

test('export endpoints default to redacted, reject unconfirmed mode=full, and disk holds zero plaintext prompt/response bytes', async () => {
  // 1. Trajectories export defaults to redacted
  const trajRedacted = await reqJson('/api/trajectories/export');
  assert.equal(trajRedacted.res.status, 200);
  assert.equal(trajRedacted.res.headers.get('x-local-router-export-mode'), 'redacted');
  assert.equal(trajRedacted.text.includes('UNIQUE_TIER2_PROMPT_CANARY_887766'), false, 'redacted export hides prompt');
  assert.equal(trajRedacted.text.includes('TIER2_DEGRADED_ANSWER_OK'), false, 'redacted export hides response');

  // 2. mode=full without confirm fails closed with 400
  const trajUnconfirmed = await reqJson('/api/trajectories/export?mode=full');
  assert.equal(trajUnconfirmed.res.status, 400);

  // 3. mode=full&confirm=plaintext decrypts and returns plaintext
  const trajFull = await reqJson('/api/trajectories/export?mode=full&confirm=plaintext');
  assert.equal(trajFull.res.status, 200);
  assert.equal(trajFull.res.headers.get('x-local-router-export-mode'), 'full');
  assert.equal(trajFull.text.includes('UNIQUE_TIER2_PROMPT_CANARY_887766'), true);

  // 4. Expert logs export follows the same explicit boundary
  const logsRedacted = await reqJson('/api/logs/export');
  assert.equal(logsRedacted.res.status, 200);
  assert.equal(logsRedacted.res.headers.get('x-local-router-export-mode'), 'redacted');
  assert.equal(logsRedacted.text.includes('TIER2_DEGRADED_ANSWER_OK'), false);

  const logsUnconfirmed = await reqJson('/api/logs/export?mode=full');
  assert.equal(logsUnconfirmed.res.status, 400);

  const logsFull = await reqJson('/api/logs/export?mode=full&confirm=plaintext');
  assert.equal(logsFull.res.status, 200);
  assert.equal(logsFull.res.headers.get('x-local-router-export-mode'), 'full');

  // 5. Verify disk under testHome/.config/local-router has zero plaintext prompt/response bytes
  const cfgDir = join(testHome, '.config', 'local-router');
  const checkFiles = [];
  const walk = (d) => {
    if (!existsSync(d)) return;
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else checkFiles.push(full);
    }
  };
  walk(cfgDir);
  for (const f of checkFiles) {
    const raw = readFileSync(f, 'utf8');
    assert.equal(raw.includes('UNIQUE_TIER2_PROMPT_CANARY_887766'), false, `disk file ${f} leaked prompt`);
    assert.equal(raw.includes('TIER2_DEGRADED_ANSWER_OK'), false, `disk file ${f} leaked response`);
    assert.equal(raw.includes('GLM54_CANARY_REPLY_OK'), false, `disk file ${f} leaked glm54 response`);
  }
});
