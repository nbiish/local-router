import test from 'node:test';
import assert from 'node:assert/strict';
import {
  gatewayModelAllowedForRouter,
  gatewayModelCatalogDisplay,
  gatewayPresentedModelId,
  gatewayPresentedModelSegment,
  isGatewayRouterModel,
  isKiloFreeModel,
  isClineFreeModel,
  resolveGatewayPresentedLegacyId
} from '../build/gateway-provider-catalog.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('gateway presented segments are unique for :free models', () => {
  const a = gatewayPresentedModelSegment('openrouter/free');
  const b = gatewayPresentedModelSegment('kilo-auto/free');
  assert.notEqual(a, b);
  assert.equal(a, 'openrouter-free');
  assert.equal(b, 'kilo-auto-free');
});

test('kilo-auto/free excluded from routing; openrouter/free allowed', () => {
  assert.equal(isGatewayRouterModel('kilo-auto/free'), true);
  assert.equal(isGatewayRouterModel('openrouter/free'), false);
  assert.equal(gatewayModelAllowedForRouter('kilo', 'openrouter/free'), true);
  assert.equal(gatewayModelAllowedForRouter('kilo', 'kilo-auto/free'), false);
  assert.equal(gatewayModelAllowedForRouter('cline', 'openrouter/free'), false);
});

test('kilo free tier allowlist', () => {
  assert.equal(isKiloFreeModel('stepfun/step-3.7-flash:free'), true);
  assert.equal(isKiloFreeModel('nvidia/nemotron-3-super-120b-a12b:free'), true);
  assert.equal(isKiloFreeModel('nvidia/nemotron-3-ultra-550b-a55b:free'), true);
  assert.equal(isKiloFreeModel('openrouter/free'), true);
  assert.equal(isKiloFreeModel('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free'), true);
  assert.equal(isKiloFreeModel('openrouter/owl-alpha'), false);
  assert.equal(isKiloFreeModel('poolside/laguna-m.1:free'), true);
  assert.equal(isKiloFreeModel('anthropic/claude-opus-4.8'), false);
  assert.equal(isKiloFreeModel('deepseek/deepseek-v4-flash'), false);
});

test('cline free tier allowlist and chat-proven paid catalog', () => {
  assert.equal(isClineFreeModel('nvidia/nemotron-3-ultra-550b-a55b:free'), true);
  assert.equal(isClineFreeModel('minimax/minimax-m3'), true);
  assert.equal(isClineFreeModel('openrouter/free'), false);
  assert.equal(isClineFreeModel('deepseek/deepseek-v4-flash'), true);
  assert.equal(isClineFreeModel('deepseek/deepseek-v4-pro'), false);
  assert.equal(gatewayModelAllowedForRouter('cline', 'deepseek/deepseek-v4-pro'), true);
  assert.equal(gatewayModelAllowedForRouter('cline', 'qwen/qwen3.7-max'), true);
  assert.equal(gatewayModelAllowedForRouter('cline', 'google/gemini-2.5-flash'), false);
  assert.equal(gatewayModelAllowedForRouter('cline', 'anthropic/claude-sonnet-4-6'), false);
});

test('kilo gateway allows catalog models except meta-routers', () => {
  assert.equal(gatewayModelAllowedForRouter('kilo', 'deepseek/deepseek-v4-pro'), true);
  assert.equal(gatewayModelAllowedForRouter('kilo', 'anthropic/claude-opus-4.8'), true);
  assert.equal(gatewayModelAllowedForRouter('kilo', 'kilo-auto/free'), false);
});

test('gateway presented IDs include explicit tier suffixes', () => {
  assert.equal(gatewayPresentedModelId('cline', 'minimax/minimax-m3'), 'cline-minimax-minimax-m3-free');
  assert.equal(gatewayPresentedModelId('cline', 'deepseek/deepseek-v4-pro'), 'cline-deepseek-deepseek-v4-pro-paid');
  assert.equal(gatewayPresentedModelId('kilo', 'deepseek/deepseek-v4-flash'), 'kilo-deepseek-deepseek-v4-flash-paid');
  assert.equal(gatewayPresentedModelId('kilo', 'stepfun/step-3.7-flash:free'), 'kilo-stepfun-step-3.7-flash-free');
  assert.equal(
    resolveGatewayPresentedLegacyId('cline-minimax-minimax-m3'),
    'cline-minimax-minimax-m3-free'
  );
});

test('gateway catalog display preserves decimal versions, brand casing, and upstream variant labels', () => {
  assert.equal(
    gatewayModelCatalogDisplay('kilo', 'deepseek/deepseek-v4.1-flash-1214:tee'),
    'kilo:DeepSeek V4.1 Flash 1214 — Confidential Enclave (TEE) (paid)'
  );
  assert.equal(
    gatewayModelCatalogDisplay('kilo', 'deepseek/deepseek-v4.1-flash-1214:batch'),
    'kilo:DeepSeek V4.1 Flash 1214 — Batch API only (/api/v1/batches) (paid)'
  );
  assert.equal(
    gatewayModelCatalogDisplay('kilo', 'amazon/ergo-1.0:tee'),
    'kilo:Ergo 1.0 — Confidential Enclave (TEE) (paid)'
  );
  assert.equal(
    gatewayModelCatalogDisplay('kilo', 'google/gemma-4-31b-it:tee'),
    'kilo:Gemma 4 31B IT — Confidential Enclave (TEE) (paid)'
  );
  assert.equal(
    gatewayModelCatalogDisplay('kilo', 'qwen/qwen3.5-27b:tee'),
    'kilo:Qwen3.5 27B — Confidential Enclave (TEE) (paid)'
  );
  assert.equal(
    gatewayModelCatalogDisplay('kilo', 'stepfun/step-3.7-flash:free'),
    'kilo:Step 3.7 Flash (free)'
  );
  // Presented IDs must remain unchanged for backwards compatibility with saved chains
  assert.equal(
    gatewayPresentedModelId('kilo', 'deepseek/deepseek-v4.1-flash-1214:tee'),
    'kilo-deepseek-deepseek-v4.1-flash-1214-tee-paid'
  );
});

test('providers catalog UI surfaces truthful :tee confidential and :batch endpoint badges', () => {
  const layoutSrc = fs.readFileSync(path.join(ROOT, 'src', 'ui', 'pages', 'layout.ts'), 'utf8');
  assert.ok(layoutSrc.includes('Confidential Enclave (TEE)'), 'UI must explain :tee as Confidential Enclave (TEE)');
  assert.ok(layoutSrc.includes('NOT :free'), 'UI tooltip must clarify :tee is distinct from :free');
  assert.ok(layoutSrc.includes('Batch API only'), 'UI must label batch-only models explicitly');
  assert.ok(layoutSrc.includes('batchEndpoint'), 'UI must render the exact batch endpoint URL');
  assert.ok(layoutSrc.includes('minmax(340px, 1fr)'), 'provider catalog cards must not squish to 240px');
  assert.ok(layoutSrc.includes('model-row-actions'), 'model row actions must group cleanly with flex-wrap');
});
