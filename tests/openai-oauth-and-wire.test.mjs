import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { scrubbedEnv } from './test-env.mjs';
import {
  chatBodyToCodexResponsesBody,
  codexResponsesStreamToChatResponse
} from '../build/providers/openai-codex-wire.js';
import {
  buildOpenAIAuthUrl,
  extractOpenAIAccountFromTokens,
  isLocalRouterPlaceholderKey,
  isOAuthProvider,
  listOAuthProviders
} from '../build/oauth-providers.js';

function makeJwt(payload) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64(payload)}.signature`;
}

// ---------------------------------------------------------------------------
// 1. Unit tests: OpenAI OAuth helpers & placeholder guards
// ---------------------------------------------------------------------------

test('openai is registered as a first-class OAuth provider', () => {
  assert.equal(isOAuthProvider('openai'), true);
  assert.ok(listOAuthProviders().includes('openai'));
});

test('isLocalRouterPlaceholderKey rejects loopback sentinels and accepts real keys', () => {
  assert.equal(isLocalRouterPlaceholderKey('local-router'), true);
  assert.equal(isLocalRouterPlaceholderKey(' LOCAL-ROUTER '), true);
  assert.equal(isLocalRouterPlaceholderKey('local-router-localhost-no-auth'), true);
  assert.equal(isLocalRouterPlaceholderKey('sk-proj-example123'), false);
  assert.equal(isLocalRouterPlaceholderKey(''), false);
  assert.equal(isLocalRouterPlaceholderKey(undefined), false);
});

test('buildOpenAIAuthUrl produces standard Codex PKCE authorization URL', () => {
  const authUrl = buildOpenAIAuthUrl('http://localhost:1455/auth/callback', 'state-xyz', 'challenge-abc');
  const parsed = new URL(authUrl);
  assert.equal(parsed.origin, 'https://auth.openai.com');
  assert.equal(parsed.pathname, '/oauth/authorize');
  assert.equal(parsed.searchParams.get('response_type'), 'code');
  assert.equal(parsed.searchParams.get('client_id'), 'app_EMoamEEZ73f0CkXaXp7hrann');
  assert.equal(parsed.searchParams.get('redirect_uri'), 'http://localhost:1455/auth/callback');
  assert.equal(parsed.searchParams.get('scope'), 'openid profile email offline_access');
  assert.equal(parsed.searchParams.get('code_challenge'), 'challenge-abc');
  assert.equal(parsed.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(parsed.searchParams.get('state'), 'state-xyz');
  assert.equal(parsed.searchParams.get('codex_cli_simplified_flow'), 'true');
  assert.equal(parsed.searchParams.get('id_token_add_organizations'), 'true');
  assert.equal(parsed.searchParams.get('originator'), 'codex_cli_rs');
});

test('extractOpenAIAccountFromTokens decodes chatgpt_account_id, email, plan, and exp', () => {
  const expSec = Math.floor(Date.now() / 1000) + 7200;
  const accessToken = makeJwt({
    exp: expSec,
    'https://api.openai.com/auth': {
      chatgpt_account_id: 'acct_test_123',
      chatgpt_plan_type: 'plus'
    }
  });
  const idToken = makeJwt({
    email: 'dev@example.test',
    sub: 'auth0|user1'
  });

  const info = extractOpenAIAccountFromTokens({ accessToken, idToken });
  assert.equal(info.accountId, 'acct_test_123');
  assert.equal(info.accountLabel, 'dev@example.test (plus)');
  assert.equal(info.expiresAt, expSec * 1000);
});

// ---------------------------------------------------------------------------
// 2. Unit tests: Codex Responses wire translation
// ---------------------------------------------------------------------------

test('chatBodyToCodexResponsesBody projects onto strict Codex allowlist', () => {
  const translated = chatBodyToCodexResponsesBody({
    model: 'gpt-5.5',
    temperature: 0.2,
    top_p: 0.9,
    max_tokens: 4096,
    max_completion_tokens: 4096,
    stream: false,
    stream_options: { include_usage: true },
    metadata: { trace: 'strip-me' },
    reasoning_effort: 'high',
    prompt_cache_key: 'session-abc',
    messages: [
      { role: 'system', content: 'Be terse.' },
      { role: 'developer', content: 'Follow rules.' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Inspect this image' },
          { type: 'image_url', image_url: { url: 'https://example.test/a.png', detail: 'high' } }
        ]
      },
      {
        role: 'assistant',
        content: 'Calling tool',
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_time', arguments: '{"tz":"UTC"}' } }]
      },
      { role: 'tool', tool_call_id: 'call_1', content: '{"now":"12:00"}' }
    ],
    tools: [
      {
        type: 'function',
        function: {
          name: 'get_time',
          description: 'Get current time',
          parameters: { type: 'object', properties: { tz: { type: 'string' } } }
        }
      }
    ],
    tool_choice: { type: 'function', function: { name: 'get_time' } }
  });

  assert.equal(translated.model, 'gpt-5.5');
  assert.equal(translated.instructions, 'Be terse.\n\nFollow rules.');
  assert.equal(translated.store, false);
  assert.equal(translated.stream, true);
  assert.deepEqual(translated.reasoning, { effort: 'high', summary: 'auto' });
  assert.equal(translated.prompt_cache_key, 'session-abc');
  assert.deepEqual(translated.tool_choice, { type: 'function', name: 'get_time' });
  assert.equal(translated.tools.length, 1);
  assert.equal(translated.tools[0].name, 'get_time');

  // Strict allowlist: forbidden fields must be absent.
  for (const forbidden of ['temperature', 'top_p', 'max_tokens', 'max_completion_tokens', 'max_output_tokens', 'stream_options', 'metadata', 'messages']) {
    assert.equal(forbidden in translated, false, `forbidden Codex field must be stripped: ${forbidden}`);
  }

  assert.equal(translated.input.length, 4);
  assert.equal(translated.input[0].role, 'user');
  assert.equal(translated.input[0].content[0].type, 'input_text');
  assert.equal(translated.input[0].content[1].type, 'input_image');
  assert.equal(translated.input[1].role, 'assistant');
  assert.equal(translated.input[2].type, 'function_call');
  assert.equal(translated.input[2].call_id, 'call_1');
  assert.equal(translated.input[3].type, 'function_call_output');
  assert.equal(translated.input[3].call_id, 'call_1');
});

test('codexResponsesStreamToChatResponse translates text, reasoning, tool_calls, and usage (non-streaming & streaming)', async () => {
  const ssePayload = [
    `event: response.created\ndata: ${JSON.stringify({ type: 'response.created', response: { id: 'resp_1', model: 'gpt-5.5' } })}\n\n`,
    `event: response.reasoning_summary_text.delta\ndata: ${JSON.stringify({ type: 'response.reasoning_summary_text.delta', delta: 'Thinking...' })}\n\n`,
    `event: response.output_text.delta\ndata: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'Hello ' })}\n\n`,
    `event: response.output_text.delta\ndata: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'Codex!' })}\n\n`,
    `event: response.output_item.added\ndata: ${JSON.stringify({ type: 'response.output_item.added', item: { id: 'fc_1', call_id: 'call_42', type: 'function_call', name: 'run_check', arguments: '' } })}\n\n`,
    `event: response.function_call_arguments.delta\ndata: ${JSON.stringify({ type: 'response.function_call_arguments.delta', item_id: 'fc_1', delta: '{"ok":true}' })}\n\n`,
    `event: response.completed\ndata: ${JSON.stringify({
      type: 'response.completed',
      response: {
        id: 'resp_1',
        model: 'gpt-5.5',
        status: 'completed',
        usage: {
          input_tokens: 120,
          output_tokens: 45,
          total_tokens: 165,
          input_tokens_details: { cached_tokens: 64 },
          output_tokens_details: { reasoning_tokens: 15 }
        }
      }
    })}\n\n`
  ].join('');

  // Non-streaming JSON
  const nonStreamRes = await codexResponsesStreamToChatResponse(
    new globalThis.Response(ssePayload, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    { stream: false, model: 'gpt-5.5' }
  );
  assert.equal(nonStreamRes.status, 200);
  const json = await nonStreamRes.json();
  assert.equal(json.id, 'resp_1');
  assert.equal(json.object, 'chat.completion');
  assert.equal(json.choices[0].message.content, 'Hello Codex!');
  assert.equal(json.choices[0].message.reasoning_content, 'Thinking...');
  assert.equal(json.choices[0].message.tool_calls[0].id, 'call_42');
  assert.equal(json.choices[0].message.tool_calls[0].function.name, 'run_check');
  assert.equal(json.choices[0].message.tool_calls[0].function.arguments, '{"ok":true}');
  assert.equal(json.choices[0].finish_reason, 'tool_calls');
  assert.equal(json.usage.prompt_tokens, 120);
  assert.equal(json.usage.completion_tokens, 45);
  assert.equal(json.usage.prompt_tokens_details.cached_tokens, 64);
  assert.equal(json.usage.completion_tokens_details.reasoning_tokens, 15);

  // Streaming SSE
  const streamRes = await codexResponsesStreamToChatResponse(
    new globalThis.Response(ssePayload, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    { stream: true, model: 'gpt-5.5' }
  );
  assert.equal(streamRes.status, 200);
  assert.match(streamRes.headers.get('content-type') || '', /text\/event-stream/);
  const streamText = await streamRes.text();
  assert.ok(streamText.includes('"content":"Hello "'));
  assert.ok(streamText.includes('"content":"Codex!"'));
  assert.ok(streamText.includes('"reasoning_content":"Thinking..."'));
  assert.ok(streamText.includes('"name":"run_check"'));
  assert.ok(streamText.includes('"finish_reason":"tool_calls"'));
  assert.ok(streamText.includes('data: [DONE]'));
});

test('codexResponsesStreamToChatResponse fails closed (HTTP 502) on response.failed', async () => {
  const failSse = `event: response.failed\ndata: ${JSON.stringify({
    type: 'response.failed',
    response: { error: { message: 'Usage limit exceeded', code: 'rate_limit_exceeded' } }
  })}\n\n`;
  const res = await codexResponsesStreamToChatResponse(
    new globalThis.Response(failSse, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    { stream: false, model: 'gpt-5.5' }
  );
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.match(body.error.message, /Usage limit exceeded/);
});

// ---------------------------------------------------------------------------
// 3. End-to-end integration test: OpenAI OAuth, API key fallback & fallback-models
// ---------------------------------------------------------------------------

const port = String(29600 + Math.floor(Math.random() * 400));
const baseUrl = `http://127.0.0.1:${port}`;

let serverProcess;
let mockOpenAIServer;
let mockOpenAIBaseUrl = '';
let mockRequests = [];
let mockForceCodex429 = false;
let mockFallbackServer;
let mockFallbackBaseUrl = '';
let testHome = '';
let serverLogs = '';

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : null;
}

async function startMocks() {
  mockOpenAIServer = createServer(async (req, res) => {
    const body = req.method === 'POST' ? await readBody(req) : null;
    mockRequests.push({ method: req.method, url: req.url, headers: req.headers, body });

    if (req.method === 'GET' && req.url?.startsWith('/models')) {
      if (req.url.includes('client_version=')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          models: [
            { slug: 'gpt-5.5', context_window: 272000, max_output_tokens: 128000, input_modalities: ['text', 'image'], default_reasoning_level: 'medium', visibility: 'list' },
            { slug: 'gpt-5.4-mini', context_window: 272000, max_output_tokens: 128000, input_modalities: ['text', 'image'], default_reasoning_level: 'medium', visibility: 'list' }
          ]
        }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'gpt-5.5', object: 'model', owned_by: 'openai' }] }));
      return;
    }

    if (req.method === 'POST' && req.url === '/responses') {
      if (mockForceCodex429) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'ChatGPT Codex quota exhausted', type: 'rate_limit_error' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`event: response.created\ndata: ${JSON.stringify({ type: 'response.created', response: { id: 'resp_live', model: body?.model || 'gpt-5.5' } })}\n\n`);
      res.write(`event: response.output_text.delta\ndata: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'CODEX-OAUTH-OK' })}\n\n`);
      res.end(`event: response.completed\ndata: ${JSON.stringify({
        type: 'response.completed',
        response: {
          id: 'resp_live',
          model: body?.model || 'gpt-5.5',
          status: 'completed',
          usage: { input_tokens: 12, output_tokens: 4, total_tokens: 16 }
        }
      })}\n\n`);
      return;
    }

    if (req.method === 'POST' && req.url === '/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-apikey',
        object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', content: 'OPENAI-APIKEY-OK' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }
      }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });
  await new Promise((resolve) => mockOpenAIServer.listen(0, '127.0.0.1', resolve));
  mockOpenAIBaseUrl = `http://127.0.0.1:${mockOpenAIServer.address().port}`;

  mockFallbackServer = createServer(async (req, res) => {
    await readBody(req);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'chatcmpl-fallback',
      object: 'chat.completion',
      choices: [{ index: 0, message: { role: 'assistant', content: 'FALLBACK-SECOND-STAGE-OK' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 4, completion_tokens: 4, total_tokens: 8 }
    }));
  });
  await new Promise((resolve) => mockFallbackServer.listen(0, '127.0.0.1', resolve));
  mockFallbackBaseUrl = `http://127.0.0.1:${mockFallbackServer.address().port}/v1`;
}

async function startServer(extraEnv = {}) {
  serverLogs = '';
  serverProcess = spawn(process.execPath, ['build/index.js'], {
    cwd: process.cwd(),
    env: {
      ...scrubbedEnv(),
      HOME: testHome,
      USERPROFILE: testHome,
      CODEX_HOME: join(testHome, '.codex'),
      LOCAL_ROUTER_CONFIG_DIR: join(testHome, '.config', 'local-router'),
      PORT: port,
      OPENAI_API_KEY: 'local-router',
      LOCAL_ROUTER_SKIP_PQC_LOAD: 'true',
      LOCAL_ROUTER_SKIP_OLLAMA_ENSURE: 'true',
      LOCAL_ROUTER_SKIP_OS_ENV: '1',
      LOCAL_ROUTER_FALLBACK_BASE_RETRY_SECONDS: '0',
      LOCAL_ROUTER_PROVIDER_OPENAI_BASE_URL: mockOpenAIBaseUrl,
      LOCAL_ROUTER_PROVIDER_DEEPSEEK_BASE_URL: mockFallbackBaseUrl,
      LOCALROUTER_DEEPSEEK_API_KEY: 'test-deepseek-key',
      LOCAL_ROUTER_DEV: 'true',
      ...extraEnv
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  serverProcess.stdout.on('data', (d) => { serverLogs += d.toString(); });
  serverProcess.stderr.on('data', (d) => { serverLogs += d.toString(); });

  for (let i = 0; i < 120; i += 1) {
    if (serverProcess.exitCode !== null) {
      throw new Error(`Server exited early.\nLogs:\n${serverLogs}`);
    }
    try {
      const r = await fetch(`${baseUrl}/api/version`);
      if (r.ok) return;
    } catch {}
    await delay(100);
  }
  throw new Error(`Server failed to start.\nLogs:\n${serverLogs}`);
}

async function stopServer() {
  if (serverProcess && !serverProcess.killed && serverProcess.exitCode === null) {
    serverProcess.kill('SIGTERM');
    await once(serverProcess, 'exit').catch(() => {});
  }
  serverProcess = undefined;
}

test.before(async () => {
  testHome = mkdtempSync(join(tmpdir(), 'lr-openai-e2e-'));
  mkdirSync(join(testHome, '.codex'), { recursive: true });
  await startMocks();
  await startServer();
});

test.after(async () => {
  await stopServer();
  if (mockOpenAIServer) await new Promise((resolve) => mockOpenAIServer.close(resolve));
  if (mockFallbackServer) await new Promise((resolve) => mockFallbackServer.close(resolve));
  if (testHome) rmSync(testHome, { recursive: true, force: true });
});

test('placeholder OPENAI_API_KEY="local-router" is ignored and rejected on /api/keys', async () => {
  const providersRes = await fetch(`${baseUrl}/api/provider-configs`);
  assert.equal(providersRes.status, 200);
  const providersPayload = await providersRes.json();
  const openai = providersPayload.data.find((p) => p.name === 'openai');
  assert.ok(openai, 'openai must appear in /api/provider-configs');
  assert.equal(openai.configured, false, 'placeholder OPENAI_API_KEY="local-router" must not mark openai configured');

  const keyRes = await fetch(`${baseUrl}/api/keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'openai', apiKey: 'local-router' })
  });
  assert.equal(keyRes.status, 400);
});

test('ChatGPT / Codex OAuth session routes openai/gpt-5.5 inside fallback-models and cascades on 429', async () => {
  const expSec = Math.floor(Date.now() / 1000) + 3600;
  const fakeAccessToken = makeJwt({
    exp: expSec,
    'https://api.openai.com/auth': {
      chatgpt_account_id: 'acct_live_999',
      chatgpt_plan_type: 'pro'
    }
  });
  const fakeIdToken = makeJwt({ email: 'operator@example.test' });
  writeFileSync(
    join(testHome, '.codex', 'auth.json'),
    JSON.stringify({
      auth_mode: 'chatgpt',
      OPENAI_API_KEY: null,
      tokens: {
        access_token: fakeAccessToken,
        refresh_token: 'rt_synthetic_123',
        id_token: fakeIdToken,
        account_id: 'acct_live_999'
      }
    }),
    'utf8'
  );

  // Status detects ~/.codex/auth.json automatically.
  const statusRes = await fetch(`${baseUrl}/api/oauth/status/openai`);
  assert.equal(statusRes.status, 200);
  const statusBody = await statusRes.json();
  assert.equal(statusBody.configured, true);
  assert.equal(statusBody.accountId, 'acct_live_999');
  assert.match(statusBody.accountLabel, /operator@example\.test \(pro\)/);

  // Configure fallback-models with openai/gpt-5.5 first, then deepseek/deepseek-flash.
  const fbRes = await fetch(`${baseUrl}/api/fallback-models`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'fallback-models',
      models: ['openai/gpt-5.5', 'deepseek/deepseek-flash']
    })
  });
  assert.equal(fbRes.status, 200, await fbRes.clone().text());

  // 1. Non-streaming chat completion through local-router/fallback-models hits Codex /responses
  mockRequests = [];
  mockForceCodex429 = false;
  const chatRes = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'local-router/fallback-models',
      stream: false,
      temperature: 0.7,
      max_tokens: 128,
      messages: [
        { role: 'system', content: 'System rule.' },
        { role: 'user', content: 'Say OK' }
      ]
    })
  });
  assert.equal(chatRes.status, 200);
  const chatJson = await chatRes.json();
  if (chatJson.choices[0].message.content !== 'CODEX-OAUTH-OK') {
    const traj = await (await fetch(`${baseUrl}/api/trajectories`)).json().catch(() => ({}));
    const fb = await (await fetch(`${baseUrl}/api/fallback-models`)).json().catch(() => ({}));
    assert.fail(
      `Expected CODEX-OAUTH-OK, got ${chatJson.choices[0].message.content}\n` +
      `mockRequests=${JSON.stringify(mockRequests)}\n` +
      `trajectories=${JSON.stringify(traj)}\n` +
      `fallbackModels=${JSON.stringify(fb)}`
    );
  }

  const codexReq = mockRequests.find((r) => r.url === '/responses');
  assert.ok(codexReq, 'OAuth openai request must target /responses');
  assert.equal(codexReq.headers['chatgpt-account-id'], 'acct_live_999');
  assert.equal(codexReq.headers['originator'], 'codex_cli_rs');
  assert.equal(codexReq.body.store, false);
  assert.equal(codexReq.body.stream, true);
  assert.equal(codexReq.body.instructions, 'System rule.');
  assert.equal('temperature' in codexReq.body, false, 'temperature must be stripped for Codex backend');
  assert.equal('max_tokens' in codexReq.body, false, 'max_tokens must be stripped for Codex backend');

  // 2. Streaming chat completion through local-router/fallback-models
  const streamRes = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'local-router/fallback-models',
      stream: true,
      messages: [{ role: 'user', content: 'Stream OK' }]
    })
  });
  assert.equal(streamRes.status, 200);
  const streamRaw = await streamRes.text();
  assert.ok(streamRaw.includes('CODEX-OAUTH-OK'));
  assert.ok(streamRaw.includes('data: [DONE]'));

  // 3. Quota 429 on OpenAI Codex cascades to the next fallback-models step (deepseek)
  mockForceCodex429 = true;
  const cascadeRes = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'local-router/fallback-models',
      stream: false,
      messages: [{ role: 'user', content: 'Failover check' }]
    })
  });
  assert.equal(cascadeRes.status, 200);
  const cascadeJson = await cascadeRes.json();
  assert.equal(cascadeJson.choices[0].message.content, 'FALLBACK-SECOND-STAGE-OK');
  mockForceCodex429 = false;

  // 4. Logout suppresses host ~/.codex/auth.json session cleanly; static API key then uses /chat/completions
  const logoutRes = await fetch(`${baseUrl}/api/oauth/credentials/openai`, { method: 'DELETE' });
  assert.equal(logoutRes.status, 200);
  const logoutJson = await logoutRes.json();
  assert.equal(logoutJson.configured, false);
  assert.equal(logoutJson.hostSessionRetained, true);

  const afterLogout = await (await fetch(`${baseUrl}/api/oauth/status/openai`)).json();
  assert.equal(afterLogout.configured, false);

  // Explicit login returns PKCE authUrl on auth.openai.com
  const loginRes = await fetch(`${baseUrl}/api/oauth/login/openai`, { method: 'POST' });
  assert.equal(loginRes.status, 200);
  const loginJson = await loginRes.json();
  assert.match(loginJson.authUrl, /^https:\/\/auth\.openai\.com\/oauth\/authorize\?/);

  // Save a real static OPENAI_API_KEY and verify direct /chat/completions mode
  const saveKeyRes = await fetch(`${baseUrl}/api/keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'openai', apiKey: 'sk-test-real-platform-key' })
  });
  assert.equal(saveKeyRes.status, 200);

  mockRequests = [];
  const apiKeyCall = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'openai/gpt-5.5',
      stream: false,
      messages: [{ role: 'user', content: 'API key test' }]
    })
  });
  assert.equal(apiKeyCall.status, 200);
  const apiKeyJson = await apiKeyCall.json();
  assert.equal(apiKeyJson.choices[0].message.content, 'OPENAI-APIKEY-OK');
  assert.ok(mockRequests.some((r) => r.url === '/chat/completions'), 'static API key mode must call /chat/completions');
});
