import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  normalizeModelAlias,
  pickBaselineModel,
  readContextHint,
  readOutputHint,
  reconcileCrossProviderMetadata,
  reconcileModelMetadata
} from '../build/model-metadata.js';
import { PROVIDER_MODEL_REGISTRY } from '../build/provider-model-registries.js';
import { PROVIDER_REGISTRY } from '../build/provider-registry.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('readContextHint covers every provider shape the router proxies', () => {
  // OpenAI / OpenRouter
  assert.equal(readContextHint({ context_length: 1048576 }), 1048576);
  // Gemini (Antigravity surface)
  assert.equal(readContextHint({ inputTokenLimit: 1048576, outputTokenLimit: 65536 }), 1048576);
  // GitHub Copilot model metadata
  assert.equal(readContextHint({ capabilities: { limits: { max_context_window_tokens: 128000 } } }), 128000);
  assert.equal(readContextHint({ capabilities: { limits: { max_prompt_tokens: 64000 } } }), 64000);
  // Ollama /api/show per-architecture keys
  assert.equal(readContextHint({ model_info: { 'llama.context_length': 131072 } }), 131072);
  // vLLM / llama.cpp
  assert.equal(readContextHint({ max_model_len: 32768 }), 32768);
  // Nested OpenAI-compatible limit blocks
  assert.equal(readContextHint({ limits: { context_window: 200000 } }), 200000);
  // Missing or invalid metadata is not guessed
  assert.equal(readContextHint({}), undefined);
  assert.equal(readContextHint({ context_length: 0 }), undefined);
  assert.equal(readContextHint({ context_length: -5 }), undefined);
});

test('readOutputHint covers Gemini, Copilot, OpenRouter and Ollama shapes', () => {
  assert.equal(readOutputHint({ outputTokenLimit: 65536 }), 65536);
  assert.equal(readOutputHint({ top_provider: { max_completion_tokens: 131072 } }), 131072);
  assert.equal(readOutputHint({ capabilities: { limits: { max_output_tokens: 8192 } } }), 8192);
  assert.equal(readOutputHint({ model_info: { 'llama.max_output_tokens': 4096 } }), 4096);
  assert.equal(readOutputHint({ max_completion_tokens: 128000 }), 128000);
  // ZenMux / OpenAI shape: `max_tokens` is the completion ceiling. The router used to ignore it
  // and fall back to the 4096 default, so a client sizing a request from /v1/models asked for a
  // fraction of what the model allows.
  assert.equal(readOutputHint({ max_tokens: 384000 }), 384000);
  assert.equal(readOutputHint({ capabilities: { max_output_tokens: 65536 } }), 65536);
  assert.equal(readOutputHint({ maxOutputTokens: 32000 }), 32000);
  assert.equal(readOutputHint({}), undefined);
});

test('normalizeModelAlias reconciles plan, display and snapshot suffixes', () => {
  assert.equal(normalizeModelAlias('z-ai/GLM-5.3-Flash:batch'), 'z-ai/glm-5.3-flash');
  assert.equal(normalizeModelAlias('~anthropic/claude-opus-latest'), 'anthropic/claude-opus');
  assert.equal(normalizeModelAlias('deepseek-ai/DeepSeek-V4.1-Flash-1017'), 'deepseek-ai/deepseek-v4.1-flash');
  assert.equal(normalizeModelAlias('glm-5.3[1m]'), 'glm-5.3');
  assert.equal(normalizeModelAlias('glm-5.4[1m]'), 'glm-5.4');
  assert.equal(normalizeModelAlias('z-ai/glm-5.3-flashx-legal'), 'z-ai/glm-5.3-flashx');
});

test('pickBaselineModel matches a dated live id to its curated family row', () => {
  const rows = [
    { model: 'deepseek-ai/DeepSeek-V4.1-Flash', contextLength: 1048576 },
    { model: 'zai-org/GLM-5.3-Flash', contextLength: 1048576 }
  ];

  assert.equal(pickBaselineModel(rows, 'deepseek-ai/DeepSeek-V4.1-Flash')?.contextLength, 1048576);
  assert.equal(pickBaselineModel(rows, 'deepseek-v4.1-flash-1017')?.contextLength, 1048576);
  assert.equal(pickBaselineModel(rows, 'deepseek-v41-flash-1017')?.contextLength, 1048576);
  assert.equal(pickBaselineModel(rows, 'deepseek-v4.1-flash-ultra-fast')?.contextLength, 1048576);
  assert.equal(pickBaselineModel(rows, 'glm-5.3-flash')?.contextLength, 1048576);
  assert.equal(pickBaselineModel(rows, 'unrelated-model'), undefined);
});

test('reconcileModelMetadata fills defaults from the registry and keeps live limits', () => {
  const result = reconcileModelMetadata({
    models: [
      { model: 'glm-5.4', contextLength: 64000, outputTokens: 4096 },
      { model: 'glm-5.3-flashx-legal', contextLength: 64000, outputTokens: 4096 },
      { model: 'glm-5.3-flash', contextLength: 64000, outputTokens: 4096 },
      { model: 'glm-5.3', contextLength: 1000000, outputTokens: 131072 },
      { model: 'deepseek-ai/DeepSeek-V4.1-Flash', contextLength: 64000, outputTokens: 384000 }
    ],
    registryRows: [
      { model: 'glm-5.4', contextLength: 1000000, outputTokens: 131072 },
      { model: 'glm-5.3-flashx', contextLength: 1048576, outputTokens: 131072 },
      { model: 'glm-5.3-flash', contextLength: 1048576, outputTokens: 131072 },
      { model: 'glm-5.3', contextLength: 1000000, outputTokens: 131072 },
      { model: 'deepseek-ai/DeepSeek-V4.1-Flash', contextLength: 1048576, outputTokens: 384000 }
    ],
    defaultContextLength: 64000,
    defaultOutputTokens: 4096
  });

  assert.equal(result.changed, 4);
  assert.equal(result.models[0].contextLength, 1000000);
  assert.equal(result.models[0].outputTokens, 131072);
  assert.equal(result.models[1].contextLength, 1048576);
  assert.equal(result.models[1].outputTokens, 131072);
  assert.equal(result.models[2].contextLength, 1048576);
  assert.equal(result.models[2].outputTokens, 131072);
  assert.equal(result.models[3].contextLength, 1000000, 'real provider limit must not be overwritten');
  assert.equal(result.models[3].outputTokens, 131072);
  assert.equal(result.models[4].contextLength, 1048576);
});

test('registry carries correct context windows for the reported models', () => {
  const zai = PROVIDER_MODEL_REGISTRY.zai;
  const glm54 = zai.find((entry) => entry.id === 'glm-5.4');
  assert.ok(glm54, 'zai/glm-5.4 must be registered');
  assert.equal(glm54.contextLength, 1000000, 'glm-5.4 context');
  assert.equal(glm54.outputTokens, 131072, 'glm-5.4 output');
  assert.equal(glm54.supportsImages, true, 'glm-5.4 is multimodal');

  for (const id of ['glm-5.3-flash', 'glm-5.3-flashx']) {
    const row = zai.find((entry) => entry.id === id);
    assert.ok(row, `zai/${id} must be registered`);
    assert.equal(row.contextLength, 1048576, `${id} context`);
    assert.equal(row.outputTokens, 131072, `${id} output`);
  }

  const xiaomi = PROVIDER_MODEL_REGISTRY['xiaomi-mimo'];
  for (const id of ['mimo-v2.6-pro', 'mimo-v2.6-flash']) {
    const row = xiaomi.find((entry) => entry.id === id);
    assert.ok(row, `xiaomi-mimo/${id} must be registered`);
    assert.equal(row.contextLength, 1050000, `${id} context`);
    assert.equal(row.outputTokens, 131072, `${id} output`);
    assert.equal(row.supportsImages, true, `${id} is multimodal`);
  }

  const opencodeZen = PROVIDER_MODEL_REGISTRY['opencode-zen'];
  const hy4Free = opencodeZen.find((entry) => entry.id === 'hy4-flash-free');
  assert.ok(hy4Free, 'opencode-zen/hy4-flash-free must be registered');
  assert.equal(hy4Free.contextLength, 1048576, 'hy4-flash-free context');
  assert.equal(hy4Free.outputTokens, 65536, 'hy4-flash-free output');

  const ds41Free = opencodeZen.find((entry) => entry.id === 'deepseek-v4.1-flash-free');
  assert.ok(ds41Free, 'opencode-zen/deepseek-v4.1-flash-free must be registered');
  assert.equal(ds41Free.contextLength, 1048576, 'deepseek-v4.1-flash-free context');
  assert.equal(ds41Free.outputTokens, 384000, 'deepseek-v4.1-flash-free output');
});

test('reconcileCrossProviderMetadata fills default-stuck limits across providers without overwriting real limits', () => {
  const result = reconcileCrossProviderMetadata({
    models: [
      { provider: 'opencode-zen', model: 'hy4-flash-free', contextLength: 64000, outputTokens: 4096 },
      { provider: 'opencode-zen', model: 'muse-ember-1.1-free', contextLength: 64000, outputTokens: 4096 },
      { provider: 'zenmux', model: 'z-ai/glm-5.3-free', contextLength: 1000000, outputTokens: 0 },
      { provider: 'zenmux', model: 'z-ai/glm-5.3', contextLength: 1000000, outputTokens: 128000 },
      { provider: 'openrouter', model: 'meta/muse-ember-1.1', contextLength: 1048576, outputTokens: 524288 },
      { provider: 'opencode-zen', model: 'deepseek-v4-flash-free', contextLength: 64000, outputTokens: 4096 },
      { provider: 'custom-gw', model: 'meta/muse-ember-1.1', contextLength: 200000, outputTokens: 32000 }
    ],
    registryByProvider: {
      'opencode-zen': [
        { model: 'hy4-flash-free', contextLength: 1048576, outputTokens: 65536 },
        { model: 'deepseek-v4-flash-free', contextLength: 200000, outputTokens: 128000 }
      ],
      'openrouter': [
        { model: 'deepseek/deepseek-v4-flash', contextLength: 1000000, outputTokens: 384000 }
      ]
    },
    defaultContextLength: 64000,
    defaultOutputTokens: 4096
  });

  assert.equal(result.changed, 4);
  // 1. Same-provider registry fills opencode-zen/hy4-flash-free
  assert.equal(result.models[0].contextLength, 1048576);
  assert.equal(result.models[0].outputTokens, 65536);
  // 2. Cross-provider live sibling fills opencode-zen/muse-ember-1.1-free
  assert.equal(result.models[1].contextLength, 1048576);
  assert.equal(result.models[1].outputTokens, 524288);
  // 3. Same-provider sibling fills missing output (0) on zenmux/z-ai/glm-5.3-free while keeping 1000000 ctx
  assert.equal(result.models[2].contextLength, 1000000);
  assert.equal(result.models[2].outputTokens, 128000);
  // 4. Same-provider registry takes precedence over cross-provider registry for opencode-zen/deepseek-v4-flash-free
  assert.equal(result.models[5].contextLength, 200000);
  assert.equal(result.models[5].outputTokens, 128000);
  // 5. Genuine provider-specific limits are never overwritten
  assert.equal(result.models[6].contextLength, 200000);
  assert.equal(result.models[6].outputTokens, 32000);
});

test('model-specs.json documents the corrected context windows', () => {
  const specs = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'model-specs.json'), 'utf8'));
  assert.ok(specs.models['glm-5.4'], 'model-specs.json must contain glm-5.4');
  assert.equal(specs.models['glm-5.4'].context, 1000000, 'glm-5.4 spec context');
  assert.equal(specs.models['glm-5.4'].output, 131072, 'glm-5.4 spec output');

  for (const [id, context] of [
    ['glm-5.3-flash', 1048576],
    ['glm-5.3-flashx', 1048576],
    ['mimo-v2.6-pro', 1050000],
    ['mimo-v2.6-flash', 1050000]
  ]) {
    assert.ok(specs.models[id], `model-specs.json must contain ${id}`);
    assert.equal(specs.models[id].context, context, `${id} spec context`);
  }
});

test('docs/providers.txt documents every built-in provider and glm-5.4 without secrets', () => {
  const docPath = path.join(ROOT, 'docs', 'providers.txt');
  assert.ok(fs.existsSync(docPath), 'docs/providers.txt must exist');
  const content = fs.readFileSync(docPath, 'utf8');
  for (const row of PROVIDER_REGISTRY) {
    assert.ok(content.includes(row.name), `docs/providers.txt must include ${row.name}`);
  }
  assert.ok(content.includes('glm-5.4'), 'docs/providers.txt must include glm-5.4');
  for (const pattern of [/\bsk-or-[a-zA-Z0-9_-]{12,}/, /\bghp_[a-zA-Z0-9]{16,}/, /\boc_sk_[a-zA-Z0-9_-]{12,}/]) {
    assert.ok(!pattern.test(content), `docs/providers.txt must not contain secret matching ${pattern}`);
  }
});
