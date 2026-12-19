import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatModelVariantDisplaySuffix,
  inferModelVariant,
  isBatchOnlyEndpointList,
  readEndpointsHint,
  readPricingPer1M,
  readUpstreamNameHint,
  resolveBatchEndpointUrl
} from '../build/model-metadata.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('readEndpointsHint, readUpstreamNameHint, and readPricingPer1M extract upstream OpenRouter shapes', () => {
  const rawTee = {
    id: 'deepseek/deepseek-v4.1-flash-1214:tee',
    name: 'DeepSeek: DeepSeek V4.1 Flash 1214 (TEE)',
    endpoints: ['/api/v1/chat/completions', '/api/v1/completions', '/api/v1/messages', '/api/v1/responses'],
    pricing: { prompt: '0.00000055', completion: '0.0000014' }
  };
  assert.deepEqual(readEndpointsHint(rawTee), [
    '/api/v1/chat/completions',
    '/api/v1/completions',
    '/api/v1/messages',
    '/api/v1/responses'
  ]);
  assert.equal(readUpstreamNameHint(rawTee), 'DeepSeek: DeepSeek V4.1 Flash 1214 (TEE)');
  assert.deepEqual(readPricingPer1M(rawTee), { input: 0.55, output: 1.4 });
  assert.equal(isBatchOnlyEndpointList(readEndpointsHint(rawTee)), false);
  assert.equal(inferModelVariant(rawTee.id, readEndpointsHint(rawTee)), 'confidential-tee');

  const rawBatch = {
    id: 'deepseek/deepseek-v4.1-flash-1214:batch',
    name: 'DeepSeek: DeepSeek V4.1 Flash 1214 (batch)',
    endpoints: ['/api/v1/batches'],
    pricing: { prompt: '0.00000005', completion: '0.00000015' }
  };
  assert.deepEqual(readEndpointsHint(rawBatch), ['/api/v1/batches']);
  assert.equal(isBatchOnlyEndpointList(readEndpointsHint(rawBatch)), true);
  assert.equal(inferModelVariant(rawBatch.id, readEndpointsHint(rawBatch)), 'batch');
  assert.deepEqual(readPricingPer1M(rawBatch), { input: 0.05, output: 0.15 });
});

test('resolveBatchEndpointUrl appends /batches for OpenRouter and Nous Portal without doubling', () => {
  assert.equal(
    resolveBatchEndpointUrl('https://openrouter.ai/api/v1', 'deepseek/deepseek-v4.1-flash-1214:batch', ['/api/v1/batches']),
    'https://openrouter.ai/api/v1/batches'
  );
  assert.equal(
    resolveBatchEndpointUrl('https://inference-api.nousresearch.com/v1/', 'deepseek/deepseek-v4.1-flash-1214:batch'),
    'https://inference-api.nousresearch.com/v1/batches'
  );
  assert.equal(
    resolveBatchEndpointUrl('https://openrouter.ai/api/v1', 'deepseek/deepseek-v4.1-flash-1214:tee', ['/api/v1/chat/completions']),
    undefined
  );
  assert.equal(
    resolveBatchEndpointUrl('https://openrouter.ai/api/v1/batches', 'deepseek/deepseek-v4.1-flash-1214:batch'),
    'https://openrouter.ai/api/v1/batches'
  );
});

test('formatModelVariantDisplaySuffix explains confidential TEE and batch-only endpoints clearly', () => {
  assert.equal(
    formatModelVariantDisplaySuffix('confidential-tee'),
    '— Confidential Enclave (TEE, encrypted & zero-retention, paid)'
  );
  assert.equal(
    formatModelVariantDisplaySuffix('batch', 'https://openrouter.ai/api/v1/batches'),
    '— Batch API only (https://openrouter.ai/api/v1/batches)'
  );
  assert.equal(formatModelVariantDisplaySuffix(undefined), '');
});

test('batch guard checks stage targetModelName (not original presentedModelName) and skips cascade', () => {
  const indexSrc = fs.readFileSync(path.join(ROOT, 'src', 'index.ts'), 'utf8');
  assert.ok(
    !indexSrc.includes('const targetCatalog = findCatalogModel(presentedModelName) || findCatalogModel(targetModelName)'),
    'batch guard must not look up original presentedModelName when checking a fallback stage'
  );
  assert.ok(
    indexSrc.includes('const targetCatalog = findCatalogModel(targetModelName) || findProviderModel(targetModelName);'),
    'batch guard must look up the stage targetModelName'
  );
  const cascadeFn = indexSrc.slice(
    indexSrc.indexOf('function shouldCascadeDirectModelToSystemFallback'),
    indexSrc.indexOf('function shouldCascadeDirectModelToSystemFallback') + 1400
  );
  assert.ok(
    cascadeFn.includes("inferModelVariant(target?.actualModel || modelName, directCatalog?.endpoints) === 'batch'"),
    'direct batch-only chat requests must not cascade into the fallback chain'
  );
});
