import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  collectDiscoveredEndpointPaths,
  describeEndpointPath,
  formatModelVariantDisplaySuffix,
  inferModelVariant,
  isBatchOnlyEndpointList,
  MODEL_DESIGNATION_GLOSSARY,
  readEndpointsHint,
  readPricingPer1M,
  readUpstreamNameHint,
  resolveBatchEndpointUrl,
  resolveEndpointUrl,
  resolveEndpointUrls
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

test('resolveEndpointUrl and resolveEndpointUrls handle /api/v1, /api/alpha, future paths, and reject off-origin SSRF', () => {
  assert.equal(
    resolveEndpointUrl('https://openrouter.ai/api/v1', '/api/v1/batches'),
    'https://openrouter.ai/api/v1/batches'
  );
  assert.equal(
    resolveEndpointUrl('https://openrouter.ai/api/v1', '/api/alpha/extractions'),
    'https://openrouter.ai/api/alpha/extractions'
  );
  assert.equal(
    resolveEndpointUrl('https://inference-api.nousresearch.com/v1', '/api/v1/batches'),
    'https://inference-api.nousresearch.com/v1/batches'
  );
  assert.equal(
    resolveEndpointUrl('https://inference-api.nousresearch.com/v1', '/api/v1/videos'),
    'https://inference-api.nousresearch.com/v1/videos'
  );
  assert.equal(
    resolveEndpointUrl('https://openrouter.ai/api/v1', '/api/v1/future-modality'),
    'https://openrouter.ai/api/v1/future-modality'
  );
  // Reject absolute or protocol-relative URLs (SSRF guard)
  assert.equal(resolveEndpointUrl('https://openrouter.ai/api/v1', 'https://evil.example/steal'), undefined);
  assert.equal(resolveEndpointUrl('https://openrouter.ai/api/v1', '//evil.example/steal'), undefined);
  assert.deepEqual(
    resolveEndpointUrls('https://openrouter.ai/api/v1', ['/api/v1/batches', '/api/v1/images', '/api/alpha/extractions']),
    {
      '/api/v1/batches': 'https://openrouter.ai/api/v1/batches',
      '/api/v1/images': 'https://openrouter.ai/api/v1/images',
      '/api/alpha/extractions': 'https://openrouter.ai/api/alpha/extractions'
    }
  );
});

test('collectDiscoveredEndpointPaths adapts dynamically to new upstream endpoints', () => {
  const census = collectDiscoveredEndpointPaths([
    { provider: 'openrouter', endpoints: ['/api/v1/chat/completions', '/api/v1/batches', '/api/v1/audio-synth'] },
    { provider: 'nous-portal', endpoints: ['/api/v1/batches', '/api/alpha/extractions'] }
  ]);
  const byPath = new Map(census.map((e) => [e.path, e]));
  assert.equal(byPath.get('/api/v1/batches').count, 2);
  assert.equal(byPath.get('/api/v1/batches').proxySupported, true);
  assert.deepEqual(byPath.get('/api/v1/batches').providers, ['nous-portal', 'openrouter']);
  assert.equal(byPath.get('/api/v1/audio-synth').proxySupported, false);
  assert.equal(describeEndpointPath('/api/v1/audio-synth'), 'Audio synth endpoint (discovered)');
  assert.equal(byPath.get('/api/alpha/extractions').description, 'Structured extraction');
});

test('providers search section includes concise model suffix legend and dynamic endpoint summary', () => {
  const providersSrc = fs.readFileSync(path.join(ROOT, 'src', 'ui', 'pages', 'providers.ts'), 'utf8');
  assert.ok(
    providersSrc.includes('Model suffix badges') || providersSrc.includes('Model suffix designations'),
    'search section must include concise model suffix legend'
  );
  assert.ok(providersSrc.includes('discoveredEndpointsSummary'), 'search section must include live discovered endpoint summary');
  assert.ok(MODEL_DESIGNATION_GLOSSARY.some((e) => e.tag === ':tee'));
  assert.ok(MODEL_DESIGNATION_GLOSSARY.some((e) => e.tag === ':batch'));
  const indexSrc = fs.readFileSync(path.join(ROOT, 'src', 'index.ts'), 'utf8');
  assert.ok(indexSrc.includes("app.get('/api/model-endpoints'"), 'must expose dynamic /api/model-endpoints census');
  assert.ok(indexSrc.includes("app.post('/v1/batches'"), 'must expose SSRF-safe /v1/batches proxy route');
  assert.ok(indexSrc.includes("app.post(['/v1/images', '/v1/images/generations']"), 'must expose /v1/images proxy routes');
  assert.ok(indexSrc.includes("app.post('/v1/videos'"), 'must expose /v1/videos proxy route');
  assert.ok(indexSrc.includes("app.get('/v1/videos/:videoId/content'"), 'must expose /v1/videos/:id/content binary proxy');
  assert.ok(indexSrc.includes("app.post(['/v1/extractions', '/api/alpha/extractions']"), 'must expose /v1/extractions proxy route');

  // All 9 currently discovered upstream endpoints must be marked proxySupported: true
  const all9 = collectDiscoveredEndpointPaths([
    {
      provider: 'openrouter',
      endpoints: [
        '/api/v1/chat/completions',
        '/api/v1/completions',
        '/api/v1/messages',
        '/api/v1/responses',
        '/api/v1/batches',
        '/api/v1/embeddings',
        '/api/v1/images',
        '/api/v1/videos',
        '/api/alpha/extractions'
      ]
    }
  ]);
  for (const ep of all9) {
    assert.equal(ep.proxySupported, true, `expected ${ep.path} to report proxySupported: true`);
  }
});
