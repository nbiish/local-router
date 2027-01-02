import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const bridge = await import('../build/cli-subscription-bridge.js');

function makeExecutableScript(dir, name, jsSource) {
  const filePath = path.join(dir, name);
  const full = `#!/usr/bin/env node\n${jsSource}\n`;
  fs.writeFileSync(filePath, full, { encoding: 'utf8', mode: 0o755 });
  return filePath;
}

test('resolveSpawnInvocation handles JS scripts cross-platform and guards Windows .cmd shims', () => {
  const jsInv = bridge.resolveSpawnInvocation('/tmp/mock-cli.mjs', ['--model', 'auto'], 'win32');
  assert.equal(jsInv.command, process.execPath);
  assert.deepEqual(jsInv.args, ['/tmp/mock-cli.mjs', '--model', 'auto']);

  const winCmd = bridge.resolveSpawnInvocation('C:\\npm\\copilot.cmd', ['--model', 'auto'], 'win32');
  assert.match(winCmd.command.toLowerCase(), /cmd(\.exe)?$/);
  assert.deepEqual(winCmd.args.slice(0, 3), ['/d', '/c', 'C:\\npm\\copilot.cmd']);

  assert.throws(
    () => bridge.resolveSpawnInvocation('C:\\npm\\copilot.cmd', ['--model', 'auto&whoami'], 'win32'),
    /metacharacter/i
  );
});

test('sanitizeCliModelSlug blocks flag injection and shell metacharacters', () => {
  assert.equal(bridge.sanitizeCliModelSlug('auto'), 'auto');
  assert.equal(bridge.sanitizeCliModelSlug('auto:efficiency'), 'auto:efficiency');
  assert.equal(bridge.sanitizeCliModelSlug('gemini-4-neon-xhigh'), 'gemini-4-neon-xhigh');
  assert.equal(bridge.sanitizeCliModelSlug('claude-sonnet-5-5-high'), 'claude-sonnet-5-5-high');
  assert.equal(bridge.sanitizeCliModelSlug('--yolo'), null);
  assert.equal(bridge.sanitizeCliModelSlug('-p'), null);
  assert.equal(bridge.sanitizeCliModelSlug('auto; rm -rf /'), null);
  assert.equal(bridge.sanitizeCliModelSlug('model$(whoami)'), null);
  assert.equal(bridge.sanitizeCliModelSlug(''), null);
});

test('parseCopilotModelSpec defaults auto to balanced tier, rejects retired efficiency, and handles concrete slugs', () => {
  const prevTier = process.env.LOCAL_ROUTER_COPILOT_AUTO_TIER;
  try {
    delete process.env.LOCAL_ROUTER_COPILOT_AUTO_TIER;
    assert.deepEqual(bridge.parseCopilotModelSpec('auto'), { model: 'auto', autoTier: 'balance' });
    assert.equal(bridge.parseCopilotModelSpec('auto:efficiency'), null);
    assert.deepEqual(bridge.parseCopilotModelSpec('auto:balance'), { model: 'auto', autoTier: 'balance' });
    assert.deepEqual(bridge.parseCopilotModelSpec('auto:balanced'), { model: 'auto', autoTier: 'balance' });
    assert.deepEqual(bridge.parseCopilotModelSpec('auto:intelligence'), { model: 'auto', autoTier: 'intelligence' });
    assert.deepEqual(bridge.parseCopilotModelSpec('gpt-5.4'), { model: 'gpt-5.4' });
    assert.equal(bridge.parseCopilotModelSpec('--allow-all'), null);
  } finally {
    if (prevTier === undefined) delete process.env.LOCAL_ROUTER_COPILOT_AUTO_TIER;
    else process.env.LOCAL_ROUTER_COPILOT_AUTO_TIER = prevTier;
  }
});

test('buildIsolatedCliEnv strips loopback shims and locks down Copilot process spawning', () => {
  const prevUrl = process.env.OPENAI_BASE_URL;
  const prevKey = process.env.OPENAI_API_KEY;
  const prevAnth = process.env.ANTHROPIC_BASE_URL;
  try {
    process.env.OPENAI_BASE_URL = 'http://127.0.0.1:11434/v1';
    process.env.OPENAI_API_KEY = 'local-router';
    process.env.ANTHROPIC_BASE_URL = 'https://api.anthropic.com';
    const copEnv = bridge.buildIsolatedCliEnv('copilot');
    assert.equal(copEnv.OPENAI_BASE_URL, undefined);
    assert.equal(copEnv.OPENAI_API_KEY, undefined);
    assert.equal(copEnv.ANTHROPIC_BASE_URL, 'https://api.anthropic.com');
    assert.equal(copEnv.COPILOT_ALLOW_PROCESS_SPAWN, '0');
    assert.equal(copEnv.COPILOT_AUTO_UPDATE, 'false');
    assert.equal(copEnv.COPILOT_ALLOW_ALL, 'false');
    assert.equal(copEnv.NO_COLOR, '1');
  } finally {
    if (prevUrl === undefined) delete process.env.OPENAI_BASE_URL; else process.env.OPENAI_BASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = prevKey;
    if (prevAnth === undefined) delete process.env.ANTHROPIC_BASE_URL; else process.env.ANTHROPIC_BASE_URL = prevAnth;
  }
});

test('parseAgyModelsOutput strips spinner frames and classifies Gemini vs Claude models', () => {
  const raw = [
    '\r⠋ Fetching available models...\r⠙ Fetching available models...\rgemini-4-neon-xhigh\tGemini Neon (XHigh)',
    'gemini-4-hydrogen-low         Gemini Hydrogen (Low)',
    'claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)',
    'gemini-pro-orchestrator-neon  Orchestrator (Neon)'
  ].join('\n');
  const models = bridge.parseAgyModelsOutput(raw);
  assert.equal(models.length, 4);
  assert.equal(models[0].id, 'gemini-4-neon-xhigh');
  assert.equal(models[0].contextLength, 1_048_576);
  assert.equal(models[0].tier, 'subscription');
  assert.equal(models[2].id, 'claude-sonnet-5-5-high');
  assert.equal(models[2].contextLength, 200_000);
  assert.equal(models[2].outputTokens, 64_000);
});

test('parseAgyUsageJson & evaluateAntigravityQuotaPreflight isolate Gemini vs Claude/GPT buckets', () => {
  const now = Date.parse('2026-12-29T20:00:00Z');
  const rawJson = JSON.stringify({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.75, reset_time: '2027-01-02T16:48:05Z' },
              { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 0, reset_time: '2026-12-29T23:30:00Z' }
            ]
          },
          {
            name: 'Claude and GPT models',
            buckets: [
              { id: '3p-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 1 },
              { id: '3p-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 1 }
            ]
          }
        ]
      }
    }
  });

  const snapshot = bridge.parseAgyUsageJson(rawJson, now);
  assert.ok(snapshot);
  assert.equal(snapshot.groups.length, 2);
  assert.equal(snapshot.groups[0].groupKey, 'gemini');
  assert.equal(snapshot.groups[0].exhausted, true);
  assert.equal(snapshot.groups[0].blockingWindow, '5h');
  assert.equal(snapshot.groups[1].groupKey, '3p');
  assert.equal(snapshot.groups[1].exhausted, false);

  // Gemini models are blocked with exact retryAfterSeconds until 23:30:00Z (3.5h = 12600s)
  const geminiVerdict = bridge.evaluateAntigravityQuotaPreflight('gemini-4-neon-high', snapshot, now);
  assert.equal(geminiVerdict.allowed, false);
  if (!geminiVerdict.allowed) {
    assert.equal(geminiVerdict.retryAfterSeconds, 12600);
    assert.equal(geminiVerdict.resetTime, '2026-12-29T23:30:00Z');
  }

  // Claude models remain allowed because the 3p group is at 100%
  const claudeVerdict = bridge.evaluateAntigravityQuotaPreflight('claude-sonnet-5-5-high', snapshot, now);
  assert.equal(claudeVerdict.allowed, true);

  // Once the 5h reset time has passed, Gemini models are allowed to probe again
  const afterReset = bridge.evaluateAntigravityQuotaPreflight('gemini-4-neon-high', snapshot, Date.parse('2026-12-29T23:31:00Z'));
  assert.equal(afterReset.allowed, true);
});

test('buildCliBridgePrompt & extractCliToolCalls enforce caller tool allowlist', () => {
  const body = {
    messages: [
      { role: 'system', content: 'Be helpful' },
      { role: 'user', content: 'Check file README.md' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"README.md"}' } }] },
      { role: 'tool', tool_call_id: 'c1', name: 'read_file', content: '# Local Router' }
    ],
    tools: [
      { type: 'function', function: { name: 'read_file', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } } } } },
      { type: 'function', function: { name: 'run_tests', description: 'Run tests', parameters: { type: 'object' } } }
    ]
  };

  const built = bridge.buildCliBridgePrompt(body);
  assert.equal(built.hasTools, true);
  assert.deepEqual(built.allowedToolNames, ['read_file', 'run_tests']);
  assert.match(built.prompt, /\[LOCAL_ROUTER_STATELESS_TOOL_BRIDGE\]/);
  assert.match(built.prompt, /\[tool_result id=c1 name=read_file\]/);

  // Valid + spoofed tool call: spoofed `rm_rf` must be dropped fail-closed
  const modelOutput = [
    '<<<LR_TOOL_CALLS_JSON>>>',
    JSON.stringify({
      tool_calls: [
        { name: 'read_file', arguments: { path: 'package.json' } },
        { name: 'rm_rf', arguments: { path: '/' } }
      ]
    }),
    '<<<END_LR_TOOL_CALLS_JSON>>>'
  ].join('\n');

  const extracted = bridge.extractCliToolCalls(modelOutput, built.allowedToolNames);
  assert.equal(extracted.toolCalls.length, 1);
  assert.equal(extracted.toolCalls[0].function.name, 'read_file');
  assert.deepEqual(JSON.parse(extracted.toolCalls[0].function.arguments), { path: 'package.json' });
  assert.equal(extracted.content, null);

  // tool_choice: 'none' disables the tool bridge
  const disabled = bridge.buildCliBridgePrompt({ ...body, tool_choice: 'none' });
  assert.equal(disabled.hasTools, false);
  assert.deepEqual(disabled.allowedToolNames, []);
});

test('classifyCliBridgeError maps quota, rate limit, auth, and model errors with reset hints', () => {
  const quota = bridge.classifyCliBridgeError('github-copilot', "You've reached your weekly rate limit. Resets in 3 hours.");
  assert.equal(quota.errorType, 'upstream_http_quota');
  assert.equal(quota.status, 429);
  assert.equal(quota.retryAfterSeconds, 10800);

  const rate = bridge.classifyCliBridgeError('github-copilot', "You've hit your session rate limit. Try again in 5 minutes.");
  assert.equal(rate.errorType, 'upstream_http_rate_limit');
  assert.equal(rate.status, 429);
  assert.equal(rate.retryAfterSeconds, 300);

  const auth = bridge.classifyCliBridgeError('antigravity', 'authentication required: run agy login');
  assert.equal(auth.errorType, 'upstream_http_auth');
  assert.equal(auth.status, 401);

  const badModel = bridge.classifyCliBridgeError('antigravity', 'invalid model selection: does-not-exist is not recognized as a known model');
  assert.equal(badModel.errorType, 'upstream_model_not_found');
  assert.equal(badModel.status, 404);
});

test('runCopilotCliBridge executes isolated stdin streaming, auto-tier, tool calls, and pre-token quota failover', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-test-copilot-'));
  const prevBin = process.env.LOCAL_ROUTER_COPILOT_BIN;
  try {
    const mockCopilot = makeExecutableScript(tmpDir, 'mock-copilot.mjs', `
      import fs from 'node:fs';
      const args = process.argv.slice(2);
      const stdin = fs.readFileSync(0, 'utf8');

      // Security assertions inside mock CLI
      if (process.env.COPILOT_ALLOW_PROCESS_SPAWN !== '0') {
        console.error('Missing COPILOT_ALLOW_PROCESS_SPAWN=0');
        process.exit(2);
      }
      if (!args.includes('--no-custom-instructions') || !args.includes('--disable-builtin-mcps')) {
        console.error('Missing isolation flags');
        process.exit(2);
      }
      if (args.includes('--model') && args[args.indexOf('--model') + 1] === 'auto' && args.includes('--reasoning-effort')) {
        console.error('Error: Model "auto" does not support reasoning effort configuration.');
        process.exit(1);
      }

      if (stdin.includes('TRIGGER_QUOTA_ERR')) {
        console.log(JSON.stringify({ type: 'session.error', data: { message: "You've reached your weekly rate limit. Resets in 2 hours." } }));
        console.log(JSON.stringify({ type: 'result', exitCode: 1 }));
        process.exit(1);
      }

      if (stdin.includes('[LOCAL_ROUTER_STATELESS_TOOL_BRIDGE]')) {
        const reply = '<<<LR_TOOL_CALLS_JSON>>>\\n{"tool_calls":[{"name":"get_status","arguments":{"service":"router"}}]}\\n<<<END_LR_TOOL_CALLS_JSON>>>';
        console.log(JSON.stringify({ type: 'session.auto_mode_resolved', data: { chosenModel: 'mai-code-2-flash' } }));
        console.log(JSON.stringify({ type: 'assistant.message', data: { content: reply, model: 'mai-code-2-flash', outputTokens: 19 } }));
        console.log(JSON.stringify({ type: 'result', exitCode: 0 }));
        process.exit(0);
      }

      const tierIdx = args.indexOf('--auto-tier');
      const tier = tierIdx >= 0 ? args[tierIdx + 1] : 'default';
      console.log(JSON.stringify({ type: 'session.auto_mode_resolved', data: { chosenModel: 'mai-code-2-flash', autoTier: tier } }));
      console.log(JSON.stringify({ type: 'assistant.message_delta', data: { deltaContent: 'HELLO_' } }));
      console.log(JSON.stringify({ type: 'assistant.message_delta', data: { deltaContent: tier.toUpperCase() + '_' + stdin.length } }));
      console.log(JSON.stringify({ type: 'assistant.message', data: { content: 'HELLO_' + tier.toUpperCase() + '_' + stdin.length, model: 'mai-code-2-flash', outputTokens: 12 } }));
      console.log(JSON.stringify({ type: 'session.usage_checkpoint', data: { promptCacheBreakState: [{ lastActiveModel: 'mai-code-2-flash', models: { 'mai-code-2-flash': { prompt_tokens: 420, cache_read: 100 } } }] } }));
      console.log(JSON.stringify({ type: 'result', exitCode: 0 }));
    `);

    process.env.LOCAL_ROUTER_COPILOT_BIN = mockCopilot;
    bridge.resetCliBridgeCaches();

    // 1. Live streaming + large stdin (>40KB) + auto:balance + reasoning_effort omitted for auto
    const largePrompt = 'A'.repeat(42_000);
    const streamRes = await bridge.runCopilotCliBridge(
      { model: 'github-copilot-auto:balance', messages: [{ role: 'user', content: largePrompt }], reasoning_effort: 'high', stream: true, stream_options: { include_usage: true } },
      'auto:balance',
      'github-copilot-auto:balance',
      true,
      Date.now()
    );
    assert.equal(streamRes.ok, true);
    if (streamRes.ok) {
      assert.equal(streamRes.value.resolvedUpstreamModel, 'mai-code-2-flash');
      const sseText = await streamRes.value.response.text();
      assert.match(sseText, /"content":"HELLO_"/);
      assert.match(sseText, /"content":"BALANCE_42000"/);
      assert.match(sseText, /"prompt_tokens":420/);
      assert.match(sseText, /data: \[DONE\]/);
    }

    // 2. Tool-call roundtrip (non-streaming)
    const toolRes = await bridge.runCopilotCliBridge(
      {
        model: 'github-copilot-auto',
        messages: [{ role: 'user', content: 'Check router status' }],
        tools: [{ type: 'function', function: { name: 'get_status', parameters: { type: 'object' } } }]
      },
      'auto',
      'github-copilot-auto',
      false,
      Date.now()
    );
    assert.equal(toolRes.ok, true);
    if (toolRes.ok) {
      const json = await toolRes.value.response.json();
      assert.equal(json.choices[0].finish_reason, 'tool_calls');
      assert.equal(json.choices[0].message.tool_calls[0].function.name, 'get_status');
      assert.deepEqual(JSON.parse(json.choices[0].message.tool_calls[0].function.arguments), { service: 'router' });
    }

    // 3. Pre-first-token quota error in streaming mode must return { ok: false } for fallback failover
    const quotaRes = await bridge.runCopilotCliBridge(
      { model: 'github-copilot-auto', messages: [{ role: 'user', content: 'TRIGGER_QUOTA_ERR' }], stream: true },
      'auto',
      'github-copilot-auto',
      true,
      Date.now()
    );
    assert.equal(quotaRes.ok, false);
    if (!quotaRes.ok) {
      assert.equal(quotaRes.error.errorType, 'upstream_http_quota');
      assert.equal(quotaRes.error.status, 429);
      assert.equal(quotaRes.error.responseHeaders?.['retry-after'], '7200');
    }
  } finally {
    if (prevBin === undefined) delete process.env.LOCAL_ROUTER_COPILOT_BIN;
    else process.env.LOCAL_ROUTER_COPILOT_BIN = prevBin;
    bridge.resetCliBridgeCaches();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runAntigravityCliBridge enforces deny-all settings, effort conflict guard, streaming, tools, and quota reset headers', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-test-agy-'));
  const prevBin = process.env.LOCAL_ROUTER_AGY_BIN;
  try {
    const mockAgy = makeExecutableScript(tmpDir, 'mock-agy.mjs', `
      import fs from 'node:fs';
      const args = process.argv.slice(2);

      if (args[0] === 'login' && args[1] === '--status') {
        console.log('Signed in as tester@example.com (Google OAuth).');
        process.exit(0);
      }
      if (args[0] === 'models') {
        console.log('gemini-4-hydrogen-low  Gemini Hydrogen (Low)');
        console.log('claude-sonnet-5-5-high  Claude Sonnet 5.5 (High)');
        process.exit(0);
      }
      if (args[0] === 'usage' && args.includes('--json')) {
        console.log(JSON.stringify({
          status: 'SUCCESS',
          command: {
            name: 'usage',
            data: {
              groups: [{
                name: 'Gemini Models',
                buckets: [
                  { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 0, reset_time: new Date(Date.now() + 3600_000).toISOString() }
                ]
              }]
            }
          }
        }));
        process.exit(0);
      }

      const settingsIdx = args.indexOf('--settings');
      if (settingsIdx === -1) {
        console.error('Missing --settings');
        process.exit(2);
      }
      const settings = JSON.parse(fs.readFileSync(args[settingsIdx + 1], 'utf8'));
      if (settings.toolPermission !== 'strict' || !Array.isArray(settings.permissions?.deny) || !settings.permissions.deny.includes('command(*)')) {
        console.error('Settings missing strict deny-all isolation');
        process.exit(2);
      }

      const model = args[args.indexOf('--model') + 1];
      if (/-(low|medium|high|xhigh|max)$/i.test(model) && args.includes('--effort')) {
        console.log(JSON.stringify({ event: 'result', result: { status: 'ERROR', response: '', error: '--model ' + model + ' conflicts with --effort' } }));
        process.exit(1);
      }

      const stdinLine = fs.readFileSync(0, 'utf8').trim();
      const parsed = JSON.parse(stdinLine);
      const prompt = parsed.message.content;

      if (prompt.includes('TRIGGER_AGY_QUOTA')) {
        console.log(JSON.stringify({ event: 'result', result: { status: 'ERROR', response: '', error: 'Five hour limit reached: quota exhausted' } }));
        process.exit(1);
      }

      if (prompt.includes('[LOCAL_ROUTER_STATELESS_TOOL_BRIDGE]')) {
        const reply = '<<<LR_TOOL_CALLS_JSON>>>\\n{"tool_calls":[{"name":"inspect_plan","arguments":{"id":42}}]}\\n<<<END_LR_TOOL_CALLS_JSON>>>';
        console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: reply, usage: { input_tokens: 120, output_tokens: 30, thinking_tokens: 5, cache_read_tokens: 40, total_tokens: 150 } } }));
        process.exit(0);
      }

      console.log(JSON.stringify({ event: 'init', conversation_id: 'conv-1', init: { model } }));
      console.log(JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'AGY_' } }));
      console.log(JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: model } }));
      console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'AGY_' + model, usage: { input_tokens: 200, output_tokens: 15, thinking_tokens: 4, cache_read_tokens: 50, total_tokens: 215 } } }));
    `);

    process.env.LOCAL_ROUTER_AGY_BIN = mockAgy;
    bridge.resetCliBridgeCaches();

    // 1. Auth & model discovery
    const status = await bridge.detectAntigravityCliStatusAsync({ force: true });
    assert.equal(status.authenticated, true);
    assert.match(status.accountLabel || '', /tester@example\.com/);
    const models = await bridge.fetchAntigravityCliModels({ force: true });
    assert.equal(models.length, 2);

    // 2. Streaming inference with reasoning_effort passed in body -> must NOT conflict with `-low` slug
    const streamRes = await bridge.runAntigravityCliBridge(
      { model: 'antigravity-gemini-4-hydrogen-low', messages: [{ role: 'user', content: 'hi' }], reasoning_effort: 'high', stream: true, stream_options: { include_usage: true } },
      'gemini-4-hydrogen-low',
      'antigravity-gemini-4-hydrogen-low',
      true,
      Date.now()
    );
    assert.equal(streamRes.ok, true);
    if (streamRes.ok) {
      const sse = await streamRes.value.response.text();
      assert.match(sse, /"content":"AGY_"/);
      assert.match(sse, /"content":"gemini-4-hydrogen-low"/);
      assert.match(sse, /"cached_tokens":50/);
      assert.match(sse, /"reasoning_tokens":4/);
      assert.match(sse, /data: \[DONE\]/);
    }

    // 3. Tool-call roundtrip
    const toolRes = await bridge.runAntigravityCliBridge(
      {
        model: 'antigravity-claude-sonnet-5-5-high',
        messages: [{ role: 'user', content: 'Inspect plan 42' }],
        tools: [{ type: 'function', function: { name: 'inspect_plan', parameters: { type: 'object' } } }]
      },
      'claude-sonnet-5-5-high',
      'antigravity-claude-sonnet-5-5-high',
      false,
      Date.now()
    );
    assert.equal(toolRes.ok, true);
    if (toolRes.ok) {
      const json = await toolRes.value.response.json();
      assert.equal(json.choices[0].finish_reason, 'tool_calls');
      assert.equal(json.choices[0].message.tool_calls[0].function.name, 'inspect_plan');
      assert.equal(json.usage.prompt_tokens_details.cached_tokens, 40);
      assert.equal(json.usage.completion_tokens_details.reasoning_tokens, 5);
    }

    // 4. Quota failure triggers `agy usage --json` refresh and attaches exact retry-after header
    const quotaRes = await bridge.runAntigravityCliBridge(
      { model: 'antigravity-gemini-4-hydrogen-low', messages: [{ role: 'user', content: 'TRIGGER_AGY_QUOTA' }] },
      'gemini-4-hydrogen-low',
      'antigravity-gemini-4-hydrogen-low',
      false,
      Date.now()
    );
    assert.equal(quotaRes.ok, false);
    if (!quotaRes.ok) {
      assert.equal(quotaRes.error.errorType, 'upstream_http_quota');
      assert.equal(quotaRes.error.status, 429);
      const retryAfter = Number(quotaRes.error.responseHeaders?.['retry-after']);
      assert.ok(retryAfter >= 3500 && retryAfter <= 3660, `expected ~3600s retry-after, got ${retryAfter}`);
    }

    // 5. Subsequent call to Gemini group fails fast via cached preflight without spawning inference
    const preflightBlocked = await bridge.runAntigravityCliBridge(
      { model: 'antigravity-gemini-4-neon-high', messages: [{ role: 'user', content: 'hello' }] },
      'gemini-4-neon-high',
      'antigravity-gemini-4-neon-high',
      false,
      Date.now()
    );
    assert.equal(preflightBlocked.ok, false);
    if (!preflightBlocked.ok) {
      assert.equal(preflightBlocked.error.errorType, 'upstream_http_quota');
      assert.match(preflightBlocked.error.message, /0% remaining/);
    }
  } finally {
    if (prevBin === undefined) delete process.env.LOCAL_ROUTER_AGY_BIN;
    else process.env.LOCAL_ROUTER_AGY_BIN = prevBin;
    bridge.resetCliBridgeCaches();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('selectPreferredCliBinary prefers local-volume binaries over macOS /Volumes removable symlinks', () => {
  const realpaths = {
    '/Users/alice/.gemini/bin/agy': '/Volumes/external-ssd/dotfiles/gemini/bin/agy',
    '/Users/alice/.local/bin/agy': '/Users/alice/.local/bin/agy'
  };
  const fakeRealpath = (p) => realpaths[p] || p;

  assert.equal(
    bridge.isMacRemovableVolumePath('/Users/alice/.gemini/bin/agy', { platform: 'darwin', realpath: fakeRealpath }),
    true
  );
  assert.equal(
    bridge.isMacRemovableVolumePath('/Users/alice/.local/bin/agy', { platform: 'darwin', realpath: fakeRealpath }),
    false
  );
  assert.equal(
    bridge.selectPreferredCliBinary(
      ['/Users/alice/.gemini/bin/agy', '/Users/alice/.local/bin/agy'],
      { platform: 'darwin', realpath: fakeRealpath }
    ),
    '/Users/alice/.local/bin/agy',
    'must prefer internal-disk binary over /Volumes removable symlink on macOS'
  );
  assert.equal(
    bridge.selectPreferredCliBinary(
      ['/Users/alice/.gemini/bin/agy'],
      { platform: 'darwin', realpath: fakeRealpath }
    ),
    '/Users/alice/.gemini/bin/agy',
    'falls back to /Volumes binary when no local copy exists'
  );
  assert.equal(
    bridge.selectPreferredCliBinary(
      ['/Users/alice/.gemini/bin/agy', '/Users/alice/.local/bin/agy'],
      { platform: 'linux', realpath: fakeRealpath }
    ),
    '/Users/alice/.gemini/bin/agy',
    'preserves candidate order on non-macOS platforms'
  );

  // Fail closed on macOS when realpath throws (e.g. EPERM on a TCC-blocked symlink)
  const tccBlockedRealpath = (p) => {
    if (p === '/Users/alice/.gemini/bin/agy') {
      const err = new Error('operation not permitted');
      err.code = 'EPERM';
      throw err;
    }
    return p;
  };
  assert.equal(
    bridge.isMacRemovableVolumePath('/Users/alice/.gemini/bin/agy', {
      platform: 'darwin',
      realpath: tccBlockedRealpath,
      readlink: () => { throw new Error('EPERM'); }
    }),
    true,
    'must fail closed when realpath/readlink cannot verify local volume on macOS'
  );
  assert.equal(
    bridge.selectPreferredCliBinary(
      ['/Users/alice/.gemini/bin/agy', '/Users/alice/.local/bin/agy'],
      { platform: 'darwin', realpath: tccBlockedRealpath }
    ),
    '/Users/alice/.local/bin/agy',
    'must prefer verified local binary over a TCC-blocked candidate on macOS'
  );
});

test('shouldDowngradeAgyUnknownModelError protects live-verified models during transient offline catalog failures', async () => {
  const known = [{ id: 'gemini-4-neon-medium' }, { id: 'claude-sonnet-5-5-medium' }];
  const agyOfflineErr = 'invalid model selection (--model "gemini-4-neon-medium" --effort ""): model gemini-4-neon-medium is not recognized as a known model or custom model in settings';
  assert.equal(bridge.shouldDowngradeAgyUnknownModelError(agyOfflineErr, 'gemini-4-neon-medium', known), true);
  assert.equal(bridge.shouldDowngradeAgyUnknownModelError(agyOfflineErr, 'nonexistent-model-999', known), false);
  assert.equal(bridge.shouldDowngradeAgyUnknownModelError('not available on your plan', 'gemini-4-neon-medium', known), false);

  // End-to-end check: mock agy lists gemini-4-neon-medium in `models`, then simulates
  // an offline catalog rejection during inference — must return transient 503, not permanent 404.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-agy-offline-'));
  const prevBin = process.env.LOCAL_ROUTER_AGY_BIN;
  try {
    const mockAgy = makeExecutableScript(tmpDir, 'mock-agy-offline.mjs', `
      const args = process.argv.slice(2);
      if (args[0] === 'models') {
        process.stdout.write('gemini-4-neon-medium\\tGemini Neon (Medium)\\n');
        process.exit(0);
      }
      process.stderr.write('invalid model selection (--model "gemini-4-neon-medium" --effort ""): model gemini-4-neon-medium is not recognized as a known model or custom model in settings\\n');
      process.exit(1);
    `);
    process.env.LOCAL_ROUTER_AGY_BIN = mockAgy;
    bridge.resetCliBridgeCaches();

    const models = await bridge.fetchAntigravityCliModels({ force: true });
    assert.equal(models.some((m) => m.id === 'gemini-4-neon-medium'), true);

    const knownErrRes = await bridge.runAntigravityCliBridge(
      { model: 'antigravity-gemini-4-neon-medium', messages: [{ role: 'user', content: 'hi' }] },
      'gemini-4-neon-medium',
      'antigravity-gemini-4-neon-medium',
      false,
      Date.now()
    );
    assert.equal(knownErrRes.ok, false);
    if (!knownErrRes.ok) {
      assert.equal(knownErrRes.error.errorType, 'upstream_http_unavailable');
      assert.equal(knownErrRes.error.status, 503);
    }

    // Truly unknown model not in agyModelsCache still classifies as permanent upstream_model_not_found
    const unknownErrRes = await bridge.runAntigravityCliBridge(
      { model: 'antigravity-does-not-exist', messages: [{ role: 'user', content: 'hi' }] },
      'does-not-exist',
      'antigravity-does-not-exist',
      false,
      Date.now()
    );
    assert.equal(unknownErrRes.ok, false);
    if (!unknownErrRes.ok) {
      assert.equal(unknownErrRes.error.errorType, 'upstream_model_not_found');
      assert.equal(unknownErrRes.error.status, 404);
    }
  } finally {
    if (prevBin === undefined) delete process.env.LOCAL_ROUTER_AGY_BIN;
    else process.env.LOCAL_ROUTER_AGY_BIN = prevBin;
    bridge.resetCliBridgeCaches();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
