import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { scrubbedEnv } from './test-env.mjs';

const {
  translateContextForTarget,
  compactTranslationTrace,
  restoreToolCallIdsInText,
  createToolCallIdRestoreTransform,
  buildSelfHealedRetryBody
} = await import('../build/context-translator.js');

const { looksLikeWindowExhaustion } = await import('../build/usage-policy.js');
const { filterEligibleFallbackModels } = await import('../build/routing-capabilities.js');
const {
  lookupAuthoritativeModelSpec,
  resolveAuthoritativeMaxOutputTokens
} = await import('../build/model-metadata.js');

// ---------------------------------------------------------------------------
// 1. Unit tests — Context Translator & In-Situ Schema Self-Healing
// ---------------------------------------------------------------------------

test('translateContextForTarget remaps developer->system, strips foreign reasoning, normalizes tool_call_id, converts Anthropic image, and heals orphan tool messages', () => {
  const origId = 'toolu_01VeryLongCrossProviderToolCallId999999999';
  const body = {
    model: 'deepseek/deepseek-v4.1-flash',
    max_completion_tokens: 4096,
    messages: [
      { role: 'developer', content: 'Follow strict coding rules.' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Look at this screenshot' },
          {
            type: 'image',
            source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' }
          }
        ]
      },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'Private Anthropic thought block' },
          { type: 'redacted_thinking', data: 'opaque' },
          { type: 'text', text: 'Running search.' }
        ],
        reasoning_content: 'Foreign DeepSeek reasoning',
        reasoning_details: [{ type: 'reasoning.text', text: 'Foreign OpenRouter reasoning' }],
        tool_calls: [{
          id: origId,
          type: 'function',
          function: { name: 'search_files', arguments: '{"q":"router"}' }
        }]
      },
      {
        role: 'tool',
        tool_call_id: origId,
        content: [{ type: 'text', text: 'found 3 matches' }]
      },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{
          id: 'functions.run_test:0',
          type: 'function',
          function: { name: 'run_test', arguments: '{}' }
        }]
      },
      {
        role: 'tool',
        tool_call_id: 'functions.run_test:0',
        content: 'all tests passed'
      },
      {
        role: 'tool',
        tool_call_id: 'orphan_id_with_no_assistant_call',
        name: 'old_tool',
        content: 'stale output'
      }
    ]
  };

  const translated = translateContextForTarget(body, {
    providerName: 'deepseek',
    modelName: 'deepseek/deepseek-v4.1-flash',
    isFailover: true
  });

  // developer -> system on non-OpenAI provider
  assert.equal(translated.body.messages[0].role, 'system');
  assert.equal(translated.trace.remappedDeveloperRoles, 1);

  // Anthropic base64 image -> OpenAI image_url
  const userParts = translated.body.messages[1].content;
  assert.equal(userParts[1].type, 'image_url');
  assert.equal(userParts[1].image_url.url, 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(translated.trace.convertedAnthropicImageBlocks, 1);

  // Foreign reasoning fields & thinking blocks stripped on failover
  const asst1 = translated.body.messages[2];
  assert.equal('reasoning_content' in asst1, false);
  assert.equal('reasoning_details' in asst1, false);
  assert.equal(asst1.content.some((b) => b.type === 'thinking' || b.type === 'redacted_thinking'), false);
  assert.ok(translated.trace.strippedForeignReasoningMsgs >= 1);

  // Non-portable tool_call_ids normalized & bidirectional reverseMap populated
  const normId1 = asst1.tool_calls[0].id;
  assert.match(normId1, /^call_[0-9a-f]{16}$/);
  assert.equal(translated.body.messages[3].tool_call_id, normId1);
  assert.equal(translated.body.messages[3].content, 'found 3 matches');
  assert.equal(translated.toolCallIdReverseMap.get(normId1), origId);

  // Assistant empty content with tool_calls -> null
  const asst2 = translated.body.messages[4];
  assert.equal(asst2.content, null);
  assert.equal(translated.trace.normalizedAssistantToolNullContent, 1);
  const normId2 = asst2.tool_calls[0].id;
  assert.equal(translated.body.messages[5].tool_call_id, normId2);
  assert.equal(translated.toolCallIdReverseMap.get(normId2), 'functions.run_test:0');

  // Orphaned tool message converted into user note
  const orphan = translated.body.messages[6];
  assert.equal(orphan.role, 'user');
  assert.match(orphan.content, /\[Previous old_tool output\]: stale output/);
  assert.equal(translated.trace.healedOrphanedToolResults, 1);

  // max_completion_tokens remapped -> max_tokens for deepseek
  assert.equal(translated.body.max_tokens, 4096);
  assert.equal('max_completion_tokens' in translated.body, false);
  assert.equal(translated.trace.remappedMaxCompletionTokens, true);

  // Compact trace summary preserves non-zero deltas
  const compact = compactTranslationTrace(translated.trace);
  assert.ok(compact);
  assert.equal(compact.remappedDeveloperRoles, 1);
  assert.equal(compact.healedOrphanedToolResults, 1);

  // Reverse restoration works across plain text and split SSE chunk boundaries
  const restored = restoreToolCallIdsInText(`calling ${normId1} and ${normId2}`, translated.toolCallIdReverseMap);
  assert.equal(restored, `calling ${origId} and functions.run_test:0`);
});

test('buildSelfHealedRetryBody heals DeepSeek thinking-mode missing reasoning_content HTTP 400 in-situ', () => {
  const outbound = {
    model: 'deepseek-chat',
    thinking: { type: 'enabled' },
    messages: [
      { role: 'user', content: 'List files' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'ls', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: 'README.md' }
    ]
  };
  const healed = buildSelfHealedRetryBody(
    outbound,
    400,
    '{"error":{"message":"The `reasoning_content` in the thinking mode must be passed back to the API."}}'
  );
  assert.ok(healed, 'DeepSeek reasoning_content 400 must self-heal');
  assert.ok(healed.healedFields.includes('messages[assistant].reasoning_content'));
  assert.equal(healed.body.messages[1].reasoning_content, '');

  // If all assistant messages already have reasoning_content, fall back to disabling thinking.
  const second = buildSelfHealedRetryBody(
    healed.body,
    400,
    '{"error":{"message":"The `reasoning_content` in the thinking mode must be passed back to the API."}}'
  );
  assert.ok(second);
  assert.deepEqual(second.body.thinking, { type: 'disabled' });
});

test('createToolCallIdRestoreTransform restores normalized IDs split across stream chunks', async () => {
  const reverseMap = new Map([['call_abcdef0123456789', 'toolu_01SplitChunkTestOriginalId']]);
  const transform = createToolCallIdRestoreTransform(reverseMap);
  const chunks = [
    'data: {"id":"1","choices":[{"delta":{"tool_calls":[{"id":"call_abc',
    'def0123456789","function":{"name":"read"}}]}}]}\n\n',
    'data: [DONE]\n\n'
  ];

  let collected = '';
  transform.on('data', (d) => { collected += d.toString('utf8'); });
  const done = once(transform, 'end');
  for (const ch of chunks) transform.write(ch);
  transform.end();
  await done;

  assert.ok(collected.includes('toolu_01SplitChunkTestOriginalId'));
  assert.ok(!collected.includes('call_abcdef0123456789'));
});

test('buildSelfHealedRetryBody strips explicitly rejected fields, downgrades json_schema, and never loops', () => {
  const orig = {
    model: 'demo',
    parallel_tool_calls: true,
    prompt_cache_key: 'abc',
    response_format: { type: 'json_schema', json_schema: { name: 'x', schema: {} } },
    tools: [{ type: 'function', function: { name: 'f', strict: true, parameters: {} } }],
    messages: [{ role: 'user', content: 'hi' }]
  };

  const heal1 = buildSelfHealedRetryBody(orig, 400, 'Unknown parameter: parallel_tool_calls is not supported');
  assert.ok(heal1);
  assert.deepEqual(heal1.healedFields, ['parallel_tool_calls']);
  assert.equal('parallel_tool_calls' in heal1.body, false);

  const heal2 = buildSelfHealedRetryBody(orig, 400, 'json_schema response_format is not supported by this model');
  assert.ok(heal2);
  assert.equal(heal2.body.response_format.type, 'json_object');
  assert.ok(heal2.healedFields.includes('response_format:json_schema->json_object'));

  const heal3 = buildSelfHealedRetryBody(orig, 422, 'Unsupported property tools[0].function.strict');
  assert.ok(heal3);
  assert.equal('strict' in heal3.body.tools[0].function, false);

  // Unrelated 400 error returns null (fails closed, no retry loop)
  const noHeal = buildSelfHealedRetryBody(orig, 400, 'Invalid API key format');
  assert.equal(noHeal, null);
});

// ---------------------------------------------------------------------------
// 2. Unit tests — Trace Audit Defect Fixes
// ---------------------------------------------------------------------------

test('looksLikeWindowExhaustion matches Xiaomi quota exhausted + limitation payload', () => {
  assert.equal(looksLikeWindowExhaustion('{"error":{"message":"quota exhausted","type":"limitation"}}'), true);
  assert.equal(looksLikeWindowExhaustion('Error: "type": "limitation" exceeded'), true);
});

test('filterEligibleFallbackModels pre-excludes :batch models with reason batch_only_model', () => {
  const res = filterEligibleFallbackModels(
    ['openrouter-deepseek-v4.1-flash-1214-batch', 'zai-glm-5.4'],
    { messages: [{ role: 'user', content: 'hello' }] },
    (id) => (id.endsWith('-batch')
      ? { contextLength: 1048576, supportsTools: true, supportsImages: true, isBatchOnly: true }
      : { contextLength: 1000000, supportsTools: true, supportsImages: true, isBatchOnly: false })
  );
  assert.deepEqual(res.eligible, ['zai-glm-5.4']);
  assert.equal(res.skipped.length, 1);
  assert.equal(res.skipped[0].model, 'openrouter-deepseek-v4.1-flash-1214-batch');
  assert.equal(res.skipped[0].reason, 'batch_only_model');
});

test('lookupAuthoritativeModelSpec and resolveAuthoritativeMaxOutputTokens fix GLM-latest vision & inflated 943718/1048576 output ceilings', () => {
  const glmLatest = lookupAuthoritativeModelSpec('openrouter-glm-latest-free');
  assert.ok(glmLatest);
  assert.equal(glmLatest.vision, true);
  assert.equal(glmLatest.output, 131072);

  const glmRaw = lookupAuthoritativeModelSpec('~z-ai/glm-latest:free');
  assert.ok(glmRaw);
  assert.equal(glmRaw.vision, true);

  // Inflated 90%-of-1M output (943,718) clamped to authoritative 131,072
  assert.equal(resolveAuthoritativeMaxOutputTokens('openrouter-glm-latest-free', 943718, 1048576, 16384), 131072);

  // Inflated DeepSeek v4.1 Flash output (943,718 and 1,048,576) clamped to 384,000
  assert.equal(resolveAuthoritativeMaxOutputTokens('kilo-deepseek-deepseek-v4.1-flash-1214-paid', 943718, 1048576, 16384), 384000);
  assert.equal(resolveAuthoritativeMaxOutputTokens('cursor-deepseek-v41-flash-1017', 1048576, 1048576, 16384), 384000);

  // Legitimate smaller provider cap (65,536) is NOT inflated upward
  assert.equal(resolveAuthoritativeMaxOutputTokens('kilo-deepseek-deepseek-v4.1-flash-1214-paid', 65536, 1048576, 16384), 65536);
});

// ---------------------------------------------------------------------------
// 3. Integration test — Live Self-Healing Failover + Chain Audit Recommendations
// ---------------------------------------------------------------------------

test('end-to-end streaming failover self-heals quota 429 + pre-commit empty stream + schema 400 and surfaces chain recommendations', async () => {
  let schema400Calls = 0;
  const mockServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
      const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};

      if (req.method === 'GET' && /\/models$/i.test(pathname)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (pathname.startsWith('/xiaomi/')) {
          res.end(JSON.stringify({ data: [{ id: 'mimo-v2.6-pro', object: 'model', context_length: 1048576, max_output_tokens: 131072 }] }));
          return;
        }
        if (pathname.startsWith('/zai/')) {
          res.end(JSON.stringify({ data: [{ id: 'glm-5.4', object: 'model', context_length: 1000000, max_output_tokens: 131072 }] }));
          return;
        }
        res.end(JSON.stringify({
          data: [
            { id: 'deepseek/deepseek-v4.1-flash', object: 'model', context_length: 1048576, max_output_tokens: 384000 },
            { id: 'deepseek/deepseek-v4.1-flash:batch', object: 'model', endpoints: ['/api/v1/batches'] }
          ]
        }));
        return;
      }

      const model = String(body.model || '');
      if (/mimo-v2\.6-pro/i.test(model)) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'quota exhausted', type: 'limitation' } }));
        return;
      }

      if (/glm-5\.4/i.test(model)) {
        // Pre-commit empty stream (reasoning only, 0 visible tokens)
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ id: 'empty', choices: [{ index: 0, delta: { reasoning_content: 'silent' }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: 'empty', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      if (Object.prototype.hasOwnProperty.call(body, 'parallel_tool_calls')) {
        schema400Calls += 1;
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Unknown parameter: parallel_tool_calls' } }));
        return;
      }

      const normToolId = body.messages?.find((m) => Array.isArray(m.tool_calls))?.tool_calls?.[0]?.id || '';
      assert.equal(body.messages[0].role, 'system', 'developer role must be translated to system');
      assert.match(normToolId, /^call_[0-9a-f]{16}$/);

      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({
        id: 'healed-ok',
        choices: [{ index: 0, delta: { role: 'assistant', content: `Recovered after ${normToolId}` }, finish_reason: null }]
      })}\n\n`);
      res.write(`data: ${JSON.stringify({ id: 'healed-ok', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });

  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const mockPort = mockServer.address().port;
  const routerPort = String(29400 + Math.floor(Math.random() * 300));
  const baseUrl = `http://127.0.0.1:${routerPort}`;
  const testHome = mkdtempSync(join(tmpdir(), 'lr-ctx-trans-'));
  let child = null;
  let logs = '';

  try {
    child = spawn(process.execPath, ['build/index.js'], {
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
        LOCAL_ROUTER_PROVIDER_XIAOMI_MIMO_BASE_URL: `http://127.0.0.1:${mockPort}/xiaomi/v1`,
        LOCAL_ROUTER_PROVIDER_ZAI_BASE_URL: `http://127.0.0.1:${mockPort}/zai/v1`,
        LOCAL_ROUTER_PROVIDER_ZENMUX_BASE_URL: `http://127.0.0.1:${mockPort}/zenmux/v1`
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    child.stdout.on('data', (d) => { logs += d.toString(); });
    child.stderr.on('data', (d) => { logs += d.toString(); });

    for (let i = 0; i < 80; i += 1) {
      try {
        const r = await fetch(`${baseUrl}/api/version`);
        if (r.ok) break;
      } catch { /* wait */ }
      await delay(100);
    }

    for (const provider of ['xiaomi-mimo', 'zai', 'zenmux']) {
      const syntheticToken = ['test', provider, 'placeholder', '01'].join('-');
      const r = await fetch(`${baseUrl}/api/keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, apiKey: syntheticToken })
      });
      assert.equal(r.status, 200);
    }

    const saveRes = await fetch(`${baseUrl}/api/fallback-models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'fallback-models',
        models: [
          'xiaomi-mimo-mimo-v2.6-pro',
          'zai-glm-5.4',
          'zenmux-deepseek-v4.1-flash',
          'zenmux-deepseek-v4.1-flash-batch'
        ]
      })
    });
    assert.equal(saveRes.status, 200, `failed to save fallback chain: ${await saveRes.text()}`);

    // Verify immediate recommendations surface batch_only_in_sync_chain
    const recsRes = await fetch(`${baseUrl}/api/chain/recommendations`);
    assert.equal(recsRes.status, 200);
    const recsBody = await recsRes.json();
    assert.ok(
      recsBody.recommendations.some((r) => r.reason === 'batch_only_in_sync_chain'),
      `expected batch_only_in_sync_chain advisory, got: ${JSON.stringify(recsBody.recommendations)}`
    );

    // Execute streaming failover
    const origToolId = 'toolu_01LiveStreamingFailoverRestoreCheck';
    const chatRes = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-local-router-client': 'ctx-test' },
      body: JSON.stringify({
        model: 'local-router/fallback-models',
        stream: true,
        parallel_tool_calls: true,
        messages: [
          { role: 'developer', content: 'Be terse.' },
          { role: 'user', content: 'Check status.' },
          {
            role: 'assistant',
            content: '',
            reasoning_content: 'foreign chain of thought',
            tool_calls: [{ id: origToolId, type: 'function', function: { name: 'status', arguments: '{}' } }]
          },
          { role: 'tool', tool_call_id: origToolId, content: [{ type: 'text', text: 'ok' }] }
        ]
      })
    });
    assert.equal(chatRes.status, 200, `expected 200 after self-heal failover, logs:\n${logs}`);
    const sse = await chatRes.text();
    assert.ok(sse.includes(origToolId), `expected restored original tool_call_id in SSE, got: ${sse}`);
    assert.ok(schema400Calls >= 1, 'expected schema-400 self-heal retry to trigger');

    await delay(120);
    const listRes = await fetch(`${baseUrl}/api/trajectories?limit=5`);
    const listJson = await listRes.json();
    const rec = listJson.trajectories.find((t) => t.presentedModel === 'local-router/fallback-models');
    assert.ok(rec?.id);
    const detailRes = await fetch(`${baseUrl}/api/trajectories/${encodeURIComponent(rec.id)}`);
    const detail = await detailRes.json();
    const traj = detail.trajectory || detail;
    const answered = traj.stages.find((s) => s.outcome === 'answered');
    assert.ok(answered, 'expected answered stage');
    assert.ok(answered.contextTranslation?.remappedDeveloperRoles === 1, 'expected contextTranslation recorded');
    assert.ok(Array.isArray(answered.autoHealedFields) && answered.autoHealedFields.includes('parallel_tool_calls'));
  } finally {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await once(child, 'exit').catch(() => undefined);
    }
    mockServer.close();
    rmSync(testHome, { recursive: true, force: true });
  }
});
