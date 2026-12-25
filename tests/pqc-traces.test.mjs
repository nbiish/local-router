import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const testConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pqc-traces-cfg-'));
const testTrajDir = path.join(testConfigDir, 'trajectories');
process.env.LOCAL_ROUTER_CONFIG_DIR = testConfigDir;
process.env.LOCAL_ROUTER_TRAJECTORY_DIR = testTrajDir;
process.env.LOCAL_ROUTER_MACHINE_ID_OVERRIDE = 'machine-alpha-test-0001';

const {
  TrajectoryTracker,
  appendTrajectory,
  loadTrajectories,
  getTrajectory,
  storeReceipt,
  readReceiptPayload,
  readReceiptPayloadStrict,
  compactTrajectories,
  clearTrajectories,
  exportTrajectories,
  redactTrajectoryRecord,
  migrateLegacyTracesIfNeeded,
  resolveTrajectoryClient,
  findPermanentModelErrors,
  normalizeFinishReason,
  getTrajectoryDecryptionFailureCount,
  TRAJECTORY_SCHEMA_VERSION
} = await import('../build/trajectories.js');

const {
  clearTraceDekCache,
  decryptTraceEnvelope,
  encryptTraceEnvelope,
  scrubSensitiveText,
  TraceDecryptionError,
  TRACE_ENVELOPE_SCHEMA,
  TRACE_ENVELOPE_ALG
} = await import('../build/trace-crypto.js');

const {
  LogEntryTracker,
  loadExpertLogs,
  getExpertLogs,
  exportExpertLogs,
  clearExpertLogs,
  analyzeLogs
} = await import('../build/expert-logs.js');

const { tightenLogPermissions, rotateKnownLogs } = await import('../build/log-rotation.js');

test.after(() => {
  delete process.env.LOCAL_ROUTER_MACHINE_ID_OVERRIDE;
  fs.rmSync(testConfigDir, { recursive: true, force: true });
});

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(full));
    else results.push(full);
  }
  return results;
}

test('freshly written trajectories, spills, and expert logs contain zero plaintext prompt/response/tool-call bytes on disk', () => {
  clearTrajectories();
  clearExpertLogs();

  const canaryPrompt = 'CANARY_PROMPT_TOP_948271 ' + 'X'.repeat(500);
  const canaryResponse = 'CANARY_RESPONSE_ANSWER_618392 ' + 'Y'.repeat(500);
  const canaryThinking = 'CANARY_THINKING_TRACE_112233 ' + 'Z'.repeat(500);
  const canaryToolArg = 'CANARY_TOOL_ARG_778899_' + 'W'.repeat(500);
  const canaryOutbound = JSON.stringify({ model: 'glm-5.4', messages: [{ role: 'user', content: canaryPrompt }] });

  const logTracker = new LogEntryTracker('hermes', 'local-router/fallback-models', 'fallback');
  logTracker.setRequestDetails({
    model: 'local-router/fallback-models',
    stream: true,
    messages: [{ role: 'user', content: canaryPrompt }]
  });
  logTracker.onSuccess('zai', 'glm-5.4', 200);
  logTracker.onUsage({
    choices: [{
      delta: {
        reasoning_content: canaryThinking,
        content: canaryResponse,
        tool_calls: [{ index: 0, id: 'call-1', function: { name: 'run_cmd', arguments: `{"cmd":"${canaryToolArg}"}` } }]
      },
      finish_reason: 'tool_calls'
    }],
    usage: { prompt_tokens: 120, completion_tokens: 40 }
  });

  const tracker = new TrajectoryTracker(
    { client: 'hermes', clientSource: 'header', presentedModel: 'local-router/fallback-models', routeKind: 'fallback', routeId: 'fallback-models' },
    { model: 'local-router/fallback-models', stream: true, messages: [{ role: 'user', content: canaryPrompt }] }
  );
  tracker.setChain({
    routeId: 'fallback-models',
    configuredTargets: ['zai-glm-5.4'],
    excludedTargets: [],
    eligibleTargets: ['zai-glm-5.4'],
    requiredContext: 500,
    requiresMultimodal: false,
    planStageCount: 1,
    fallbackRevision: 82,
    advertisedServingModel: { id: 'zai-glm-5.4', contextLength: 1000000, maxOutputTokens: 131072, source: 'first_runnable' },
    pqcBundleLoaded: true
  });
  const outboundReceipt = storeReceipt(canaryOutbound);
  tracker.addStage({
    stage: 'pass-1-step-1',
    targetModel: 'zai-glm-5.4',
    provider: 'zai',
    actualModel: 'glm-5.4',
    attempt: 1,
    stageAttempts: 1,
    outcome: 'answered',
    status: 200,
    ms: 150,
    outbound: outboundReceipt
  });

  let savedRecord = null;
  logTracker.onComplete = (finished) => {
    savedRecord = tracker.finish(finished);
  };
  logTracker.onFinish(200);

  assert.ok(savedRecord, 'trajectory must be written');
  assert.equal(savedRecord.schema_version, TRAJECTORY_SCHEMA_VERSION);
  assert.equal(savedRecord.result.finishReason, 'tool_calls');
  assert.equal(typeof savedRecord.result.ttftMs, 'number');
  assert.equal(typeof savedRecord.result.tokensPerSecond, 'number');
  assert.equal(savedRecord.chain.fallbackRevision, 82);
  assert.equal(savedRecord.chain.advertisedServingModel.id, 'zai-glm-5.4');
  assert.equal(savedRecord.chain.pqcBundleLoaded, true);

  // Verify ZERO plaintext bytes exist anywhere on disk under testConfigDir!
  const allFiles = walkFiles(testConfigDir);
  assert.ok(allFiles.some((f) => f.endsWith('trajectories.jsonl')), 'trajectories.jsonl must exist');
  assert.ok(allFiles.some((f) => f.endsWith('.pqc')), 'encrypted .pqc spill files must exist');
  assert.ok(!allFiles.some((f) => f.endsWith('.txt')), 'zero plaintext .txt spill files on disk');
  assert.ok(!allFiles.some((f) => f.endsWith('expert-logs.json')), 'zero plaintext expert-logs.json on disk');
  assert.ok(allFiles.some((f) => f.endsWith('expert-logs.pqc.jsonl')), 'encrypted expert-logs.pqc.jsonl must exist');

  const canaries = [
    'CANARY_PROMPT_TOP_948271',
    'CANARY_RESPONSE_ANSWER_618392',
    'CANARY_THINKING_TRACE_112233',
    'CANARY_TOOL_ARG_778899_'
  ];
  for (const file of allFiles) {
    const raw = fs.readFileSync(file, 'utf8');
    for (const canary of canaries) {
      assert.equal(raw.includes(canary), false, `disk file ${path.basename(file)} must NOT contain plaintext ${canary}`);
    }
  }

  // Verify transparent decryption inside the authenticated local server works seamlessly.
  const loaded = getTrajectory(savedRecord.id);
  assert.ok(loaded, 'encrypted trajectory decrypts transparently');
  assert.equal(readReceiptPayload(loaded.receipts.response), canaryResponse);
  assert.equal(readReceiptPayload(loaded.receipts.thinking), canaryThinking);
  assert.equal(readReceiptPayload(loaded.stages[0].outbound), canaryOutbound);

  // Verify expert-logs reload returns metadata-only (no duplicated bodies) with stats intact.
  loadExpertLogs();
  const reloadedLogs = getExpertLogs();
  assert.equal(reloadedLogs.length, 1);
  assert.equal(reloadedLogs[0].promptTokens, 120);
  assert.equal(reloadedLogs[0].completionTokens, 40);
  assert.equal(reloadedLogs[0].content, '', 'persisted expert logs omit duplicated response content');
  assert.equal(reloadedLogs[0].thinking, '', 'persisted expert logs omit duplicated thinking');
  assert.deepEqual(reloadedLogs[0].toolCalls, [], 'persisted expert logs omit duplicated toolCalls');
  assert.equal(analyzeLogs().totalRequests, 1);
});

test('decryption fails closed on tampered ciphertext, nonce, id, or cross-machine AAD mismatch', () => {
  clearTrajectories();
  const payload = 'TAMPER_CHECK_PAYLOAD_' + 'A'.repeat(500);
  const env = encryptTraceEnvelope({
    storeDir: testTrajDir,
    kind: 'spill',
    id: 'a'.repeat(64),
    plaintext: payload,
    compress: true
  });
  assert.equal(env.schema, TRACE_ENVELOPE_SCHEMA);
  assert.equal(env.alg, TRACE_ENVELOPE_ALG);

  // Valid round-trip works
  assert.equal(
    decryptTraceEnvelope({ storeDir: testTrajDir, envelope: env, expectedKind: 'spill', expectedId: 'a'.repeat(64) }),
    payload
  );

  // 1. Tampered ciphertext fails closed
  const tamperedCt = { ...env, ctB64: env.ctB64.slice(0, -4) + (env.ctB64.endsWith('AAAA') ? 'BBBB' : 'AAAA') };
  assert.throws(
    () => decryptTraceEnvelope({ storeDir: testTrajDir, envelope: tamperedCt, expectedKind: 'spill', expectedId: 'a'.repeat(64) }),
    (err) => err instanceof TraceDecryptionError && err.code === 'tampered_or_wrong_machine'
  );

  // 2. Tampered nonce fails closed
  const tamperedNonce = { ...env, nonceB64: (env.nonceB64.startsWith('A') ? 'B' : 'A') + env.nonceB64.slice(1) };
  assert.throws(
    () => decryptTraceEnvelope({ storeDir: testTrajDir, envelope: tamperedNonce, expectedKind: 'spill', expectedId: 'a'.repeat(64) }),
    (err) => err instanceof TraceDecryptionError && err.code === 'tampered_or_wrong_machine'
  );

  // 3. Kind/id mismatch fails closed
  assert.throws(
    () => decryptTraceEnvelope({ storeDir: testTrajDir, envelope: env, expectedKind: 'trajectory' }),
    (err) => err instanceof TraceDecryptionError && err.code === 'kind_mismatch'
  );
  assert.throws(
    () => decryptTraceEnvelope({ storeDir: testTrajDir, envelope: env, expectedKind: 'spill', expectedId: 'b'.repeat(64) }),
    (err) => err instanceof TraceDecryptionError && err.code === 'id_mismatch'
  );

  // 4. Cross-machine copy (different machineIdHash AAD) fails closed
  const prevOverride = process.env.LOCAL_ROUTER_MACHINE_ID_OVERRIDE;
  try {
    process.env.LOCAL_ROUTER_MACHINE_ID_OVERRIDE = 'machine-beta-different-9999';
    clearTraceDekCache();
    assert.throws(
      () => decryptTraceEnvelope({ storeDir: testTrajDir, envelope: env, expectedKind: 'spill', expectedId: 'a'.repeat(64) }),
      (err) => err instanceof TraceDecryptionError && err.code === 'tampered_or_wrong_machine'
    );
  } finally {
    process.env.LOCAL_ROUTER_MACHINE_ID_OVERRIDE = prevOverride;
    clearTraceDekCache();
  }

  // 5. Tampered spill file on disk fails closed through readReceiptPayloadStrict & readReceiptPayload
  const receipt = storeReceipt(payload);
  const sha = receipt.sha.replace(/^sha:/, '');
  const pqcPath = path.join(testTrajDir, 'spill', `${sha}.pqc`);
  const parsed = JSON.parse(fs.readFileSync(pqcPath, 'utf8'));
  parsed.ctB64 = parsed.ctB64.slice(0, -4) + (parsed.ctB64.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  fs.writeFileSync(pqcPath, JSON.stringify(parsed), 'utf8');
  assert.throws(() => readReceiptPayloadStrict(receipt), TraceDecryptionError);
  assert.equal(readReceiptPayload(receipt), null, 'non-strict reader returns null on tampered spill');
});

test('compactTrajectories retains every stage.outbound spill referenced by retained records and drops orphans', () => {
  clearTrajectories();
  const orphanPayload = 'ORPHAN_SPILL_SHOULD_BE_DELETED_' + 'O'.repeat(600);
  const orphanReceipt = storeReceipt(orphanPayload);
  const outboundPayload = JSON.stringify({ model: 'zai/glm-5.4', messages: [{ role: 'user', content: 'KEEP_OUTBOUND_' + 'K'.repeat(600) }] });
  const outboundReceipt = storeReceipt(outboundPayload);

  const tracker = new TrajectoryTracker(
    { client: 'test', presentedModel: 'local-router/fallback-models', routeKind: 'fallback', routeId: 'fallback-models' },
    { model: 'local-router/fallback-models', messages: [{ role: 'user', content: 'hello' }] }
  );
  tracker.addStage({
    stage: 'pass-1-step-1',
    targetModel: 'zai-glm-5.4',
    provider: 'zai',
    actualModel: 'glm-5.4',
    attempt: 1,
    stageAttempts: 1,
    outcome: 'answered',
    status: 200,
    outbound: outboundReceipt
  });
  const record = tracker.finish({ status: 200, durationMs: 50 });

  compactTrajectories();

  // Retained stage.outbound spill MUST survive compaction!
  const loaded = getTrajectory(record.id);
  assert.ok(loaded);
  assert.equal(readReceiptPayload(loaded.stages[0].outbound), outboundPayload, 'retained stage.outbound spill must survive compactLog()');
  // Unreferenced orphan spill MUST be pruned!
  assert.equal(readReceiptPayload(orphanReceipt), null, 'unreferenced orphan spill must be pruned');
});

test('LOCAL_ROUTER_TRAJECTORY_MAX_MB enforces spill byte budget by pruning oldest records first', () => {
  clearTrajectories();
  const prevMax = process.env.LOCAL_ROUTER_TRAJECTORY_MAX_MB;
  try {
    // 0.002 MB = ~2 KB budget; each random-content spill is > 1.5 KB even after gzip
    process.env.LOCAL_ROUTER_TRAJECTORY_MAX_MB = '0.002';
    const ids = [];
    for (let i = 0; i < 4; i += 1) {
      // High-entropy base64 text so gzip cannot compress it below 2 KB
      const randomText = `REC_${i}_` + Buffer.from(
        Array.from({ length: 1800 }, (_, idx) => (idx * 37 + i * 113) % 251)
      ).toString('base64');
      const tracker = new TrajectoryTracker(
        { client: 'cap-test', presentedModel: 'm', routeKind: 'direct', routeId: null },
        { model: 'm', messages: [{ role: 'user', content: randomText }] }
      );
      tracker.addStage({
        stage: 'direct',
        targetModel: 'm',
        provider: 'p',
        actualModel: 'm',
        attempt: 1,
        stageAttempts: 1,
        outcome: 'answered',
        status: 200
      });
      const rec = tracker.finish({ status: 200, durationMs: 10 });
      ids.push(rec.id);
    }
    const remaining = loadTrajectories();
    assert.ok(remaining.length < 4, `expected oldest records pruned under byte cap, got ${remaining.length}`);
    assert.equal(remaining[remaining.length - 1].id, ids[ids.length - 1], 'newest record must survive');
  } finally {
    if (prevMax === undefined) delete process.env.LOCAL_ROUTER_TRAJECTORY_MAX_MB;
    else process.env.LOCAL_ROUTER_TRAJECTORY_MAX_MB = prevMax;
  }
});

test('legacy plaintext trajectories, .txt spills, and expert-logs.json migrate once losslessly with zero plaintext left', () => {
  clearTrajectories();
  clearExpertLogs();

  const legacySpillText = 'LEGACY_PLAINTEXT_SPILL_HISTORY_' + 'L'.repeat(500);
  const legacySha = crypto.createHash('sha256').update(legacySpillText, 'utf8').digest('hex');
  fs.mkdirSync(path.join(testTrajDir, 'spill'), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(testTrajDir, 'spill', `${legacySha}.txt`), legacySpillText, { mode: 0o600 });

  const legacyRecord = {
    schema_version: 3,
    id: 'traj-legacy-plaintext-1',
    timestamp: new Date().toISOString(),
    durationMs: 42,
    client: 'pi',
    presentedModel: 'local-router/fallback-models',
    routeKind: 'fallback',
    routeId: 'fallback-models',
    request: { stream: false, modalities: ['text'], toolCallsRequested: 0, messageCount: 1, promptHash: 'abcd1234abcd1234' },
    chain: null,
    stages: [{
      stage: 'pass-1-step-1',
      targetModel: 'zai-glm-5.4',
      provider: 'zai',
      actualModel: 'glm-5.4',
      attempt: 1,
      stageAttempts: 1,
      outcome: 'answered',
      status: 200,
      providerErrorPreview: '{"user_id":"user_test_legacy_999999","msg":"ok"}'
    }],
    result: {
      status: 200,
      answeredBy: { provider: 'zai', model: 'glm-5.4' },
      errorType: null,
      errorMessage: null,
      usage: { promptTokens: 50, completionTokens: 25, cachedTokens: 0, cacheWriteTokens: 0 },
      cost: { total: 0.001, prompt: 0.0005, completion: 0.0005, cached: 0 }
    },
    receipts: {
      response: { sha: `sha:${legacySha}`, bytes: legacySpillText.length, chars: legacySpillText.length, preview: legacySpillText.slice(0, 400) + '…' }
    }
  };
  fs.writeFileSync(path.join(testTrajDir, 'trajectories.jsonl'), JSON.stringify(legacyRecord) + '\n', { mode: 0o600 });

  // Also seed legacy plaintext expert-logs.json
  const legacyExpertPath = path.join(testConfigDir, 'expert-logs.json');
  fs.writeFileSync(legacyExpertPath, JSON.stringify([{
    id: 'log-legacy-1',
    timestamp: new Date().toISOString(),
    clientName: 'pi',
    requestModel: 'zai-glm-5.4',
    presentedModel: 'zai-glm-5.4',
    selectedModel: 'glm-5.4',
    provider: 'zai',
    routeKind: 'direct',
    routerId: '',
    stream: false,
    status: 200,
    durationMs: 42,
    modalities: ['text'],
    isMultimodal: false,
    toolCallsRequested: 0,
    toolCalls: [{ name: 'secret_tool', arguments: '{"secret":"LEGACY_EXPERT_TOOL_CANARY"}' }],
    thinking: 'LEGACY_EXPERT_THINKING_CANARY',
    content: 'LEGACY_EXPERT_CONTENT_CANARY',
    promptTokens: 50,
    completionTokens: 25,
    cachedTokens: 0,
    cacheWriteTokens: 0,
    costPrompt: 0,
    costCompletion: 0,
    costCached: 0,
    costTotal: 0.001,
    costWithoutCaching: 0.001,
    savingsDollars: 0
  }]), { mode: 0o600 });

  const migration = migrateLegacyTracesIfNeeded(testTrajDir);
  assert.equal(migration.migratedRecords, 1);
  assert.equal(migration.migratedSpills, 1);
  assert.equal(fs.existsSync(path.join(testTrajDir, 'spill', `${legacySha}.txt`)), false, 'legacy .txt spill removed after verified migration');
  assert.equal(fs.existsSync(path.join(testTrajDir, 'spill', `${legacySha}.pqc`)), true, 'migrated .pqc spill exists');

  const loaded = getTrajectory('traj-legacy-plaintext-1');
  assert.ok(loaded, 'migrated legacy record still readable');
  assert.equal(readReceiptPayload(loaded.receipts.response), legacySpillText, 'migrated spill decrypts identically');
  assert.equal(loaded.stages[0].providerErrorPreview.includes('user_test_legacy_999999'), false, 'user_id scrubbed during migration');

  loadExpertLogs();
  assert.equal(fs.existsSync(legacyExpertPath), false, 'legacy plaintext expert-logs.json removed after verified migration');
  assert.equal(getExpertLogs().length, 1);
  assert.equal(getExpertLogs()[0].id, 'log-legacy-1');
  assert.equal(getExpertLogs()[0].content, '', 'migrated expert log drops duplicated plaintext content');

  // Verify zero legacy canary text remains on disk anywhere
  for (const file of walkFiles(testConfigDir)) {
    const raw = fs.readFileSync(file, 'utf8');
    assert.equal(raw.includes('LEGACY_PLAINTEXT_SPILL_HISTORY_'), false);
    assert.equal(raw.includes('LEGACY_EXPERT_CONTENT_CANARY'), false);
    assert.equal(raw.includes('LEGACY_EXPERT_THINKING_CANARY'), false);
    assert.equal(raw.includes('LEGACY_EXPERT_TOOL_CANARY'), false);
  }
});

test('scrubSensitiveText redacts provider user_id, bearer tokens, API keys, JWTs, and emails; exportTrajectories defaults redacted', () => {
  const sampleUser = ['user', 'test', '2abc987654'].join('_');
  const sampleEmail = ['alice', 'example.com'].join('@');
  const sampleBearer = ['tok', 'test', 'sample', '123456'].join('_');
  const sampleProviderKey = ['sk', 'or', 'v1', 'sample000000111111222222'].join('-');
  const dirty = JSON.stringify({
    error: {
      message: 'Bad credential',
      metadata: {
        user_id: sampleUser,
        email: sampleEmail,
        auth: `Bearer ${sampleBearer}`,
        api_key: sampleProviderKey
      }
    }
  });
  const scrubbed = scrubSensitiveText(dirty);
  assert.equal(scrubbed.includes(sampleUser), false);
  assert.equal(scrubbed.includes(sampleEmail), false);
  assert.equal(scrubbed.includes(sampleBearer), false);
  assert.equal(scrubbed.includes(sampleProviderKey), false);

  clearTrajectories();
  const tracker = new TrajectoryTracker(
    { client: 'hermes', presentedModel: 'm', routeKind: 'direct', routeId: null },
    { model: 'm', messages: [{ role: 'user', content: 'SENSITIVE_EXPORT_PROMPT_4455' }] }
  );
  tracker.addStage({
    stage: 'direct',
    targetModel: 'm',
    provider: 'p',
    actualModel: 'm',
    attempt: 1,
    stageAttempts: 1,
    outcome: 'answered',
    status: 200,
    outbound: storeReceipt('{"messages":[{"role":"user","content":"SENSITIVE_EXPORT_PROMPT_4455"}]}')
  });
  tracker.finish({ status: 200, durationMs: 30, content: 'SENSITIVE_EXPORT_RESPONSE_6677' });

  const redactedNdjson = exportTrajectories();
  assert.equal(redactedNdjson.includes('SENSITIVE_EXPORT_PROMPT_4455'), false, 'default redacted export hides prompt');
  assert.equal(redactedNdjson.includes('SENSITIVE_EXPORT_RESPONSE_6677'), false, 'default redacted export hides response');
  const parsedRedacted = JSON.parse(redactedNdjson.trim());
  assert.equal(parsedRedacted.receipts.request.preview, '[REDACTED]');
  assert.equal(parsedRedacted.receipts.response.preview, '[REDACTED]');
  assert.equal(parsedRedacted.stages[0].outbound.preview, '[REDACTED]');

  const fullNdjson = exportTrajectories({ mode: 'full' });
  assert.equal(fullNdjson.includes('SENSITIVE_EXPORT_PROMPT_4455'), true, 'explicit full export includes decrypted prompt');
  assert.equal(fullNdjson.includes('SENSITIVE_EXPORT_RESPONSE_6677'), true, 'explicit full export includes decrypted response');

  assert.equal(getTrajectoryDecryptionFailureCount(), 0);
});

test('resolveTrajectoryClient checks X-Title, HTTP-Referer, X-OpenRouter-Title, and X-Stainless-* before bare OpenAI/Python', () => {
  const byTitle = resolveTrajectoryClient(undefined, 'OpenAI/Python 2.54.0', { 'x-title': 'Hermes Agent' });
  assert.equal(byTitle.client, 'Hermes Agent');
  assert.equal(byTitle.clientSource, 'header');

  const byOrTitle = resolveTrajectoryClient(undefined, 'OpenAI/Python 2.54.0', { 'x-openrouter-title': 'ainish-rag' });
  assert.equal(byOrTitle.client, 'ainish-rag');

  const byReferer = resolveTrajectoryClient(undefined, 'OpenAI/Python 2.54.0', { 'http-referer': 'https://github.com/nbiish/hermes' });
  assert.equal(byReferer.client, 'nbiish/hermes');

  const byStainless = resolveTrajectoryClient(undefined, 'OpenAI/Python 2.54.0', {
    'x-stainless-lang': 'python',
    'x-stainless-runtime': 'CPython',
    'x-stainless-package-version': '2.54.0'
  });
  assert.equal(byStainless.client, 'openai-python/cpython/2.54.0');
  assert.equal(byStainless.clientSource, 'header');

  // normalizeFinishReason covers standard + truncation + error variants
  assert.equal(normalizeFinishReason('stop'), 'stop');
  assert.equal(normalizeFinishReason('end_turn'), 'stop');
  assert.equal(normalizeFinishReason('max_tokens'), 'length');
  assert.equal(normalizeFinishReason('tool_use'), 'tool_calls');
  assert.equal(normalizeFinishReason('safety'), 'content_filter');
  assert.equal(normalizeFinishReason(undefined, 'upstream_stream_reset'), 'stream_truncated');
  assert.equal(normalizeFinishReason(undefined, 'mid_stream_error'), 'error');
});

test('findPermanentModelErrors surfaces 3+ consecutive invalid_model 400/404 failures immediately', () => {
  clearTrajectories();
  for (let i = 0; i < 3; i += 1) {
    const tracker = new TrajectoryTracker(
      { client: 'test', presentedModel: 'local-router/fallback-models', routeKind: 'fallback', routeId: 'fallback-models' },
      {}
    );
    tracker.addStage({
      stage: 'pass-1-step-1',
      targetModel: 'openrouter-muse-ember-1.1-free',
      provider: 'openrouter',
      actualModel: 'muse-ember-1.1-free',
      attempt: 1,
      stageAttempts: 1,
      outcome: 'failed',
      status: 400,
      errorType: 'upstream_model_not_found',
      providerErrorPreview: '{"error":{"message":"muse-ember-1.1-free is not a valid model ID"}}'
    });
    tracker.addStage({
      stage: 'pass-1-step-2',
      targetModel: 'zai-glm-5.4',
      provider: 'zai',
      actualModel: 'glm-5.4',
      attempt: 1,
      stageAttempts: 1,
      outcome: 'answered',
      status: 200
    });
    tracker.finish({ status: 200, durationMs: 40 });
  }

  const found = findPermanentModelErrors(undefined, 3);
  assert.equal(found.length, 1);
  assert.equal(found[0].routeId, 'fallback-models');
  assert.equal(found[0].model, 'openrouter-muse-ember-1.1-free');
  assert.equal(found[0].consecutiveFailures, 3);
});

test('tightenLogPermissions and rotateKnownLogs enforce 0600 mode on POSIX daemon logs', () => {
  if (process.platform === 'win32') return;
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-log-perm-'));
  try {
    const proxyLog = path.join(logDir, 'proxy-11434.log');
    const launchdLog = path.join(logDir, 'launchd.log');
    const launchdErr = path.join(logDir, 'launchd.err');
    for (const p of [proxyLog, launchdLog, launchdErr]) {
      fs.writeFileSync(p, 'daemon log line\n', { mode: 0o644 });
      fs.chmodSync(p, 0o644);
      assert.equal(fs.statSync(p).mode & 0o777, 0o644);
    }
    rotateKnownLogs(logDir, 11434);
    for (const p of [proxyLog, launchdLog, launchdErr]) {
      assert.equal(fs.statSync(p).mode & 0o777, 0o600, `${path.basename(p)} must be tightened to 0600`);
    }
    // Also verify tightenLogPermissions directly
    fs.chmodSync(proxyLog, 0o644);
    tightenLogPermissions(proxyLog);
    assert.equal(fs.statSync(proxyLog).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(logDir, { recursive: true, force: true });
  }
});
