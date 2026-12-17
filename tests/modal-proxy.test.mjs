import test from 'node:test';
import assert from 'node:assert/strict';

import modalProxyModule, {
  MODAL_PROXY_DEFAULT_MODEL,
  MODAL_PROXY_TEMPLATE_URL,
  getModalProxyApiKey,
  getModalProxyBaseUrl,
  isModalProxyPlaceholderUrl
} from '../build/providers/modal-proxy.js';
const modalProxyProvider = modalProxyModule.default || modalProxyModule;
import { PROVIDER_REGISTRY } from '../build/provider-registry.js';
import { PROVIDER_MODEL_REGISTRY } from '../build/provider-model-registries.js';
import { renderProvidersPage } from '../build/ui/pages/providers.js';

const MODAL_ENV_VARS = [
  'MODAL_PROXY_ENDPOINT',
  'LOCALROUTER_MODAL_PROXY_ENDPOINT',
  'LOCAL_ROUTER_PROVIDER_MODAL_PROXY_BASE_URL',
  'MODAL_PROXY_URL',
  'LOCALROUTER_MODAL_PROXY_URL',
  'MODAL_PROXY_TOKEN_ID',
  'LOCALROUTER_MODAL_PROXY_TOKEN_ID',
  'MODAL_PROXY_TOKEN_SECRET',
  'LOCALROUTER_MODAL_PROXY_TOKEN_SECRET',
  'MODAL_PROXY_API_KEY',
  'LOCALROUTER_MODAL_PROXY_API_KEY',
  'MODAL_SESSION_ID',
  'LOCALROUTER_MODAL_SESSION_ID'
];

function withCleanModalEnv(overrides, fn) {
  const saved = {};
  for (const key of MODAL_ENV_VARS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  for (const [key, value] of Object.entries(overrides || {})) {
    if (value !== undefined) process.env[key] = value;
  }
  const restore = () => {
    for (const key of MODAL_ENV_VARS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  };
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      return result.finally(restore);
    }
    restore();
    return result;
  } catch (err) {
    restore();
    throw err;
  }
}

test('modal-proxy fails closed when MODAL_PROXY_ENDPOINT is unset or placeholder', async () => {
  await withCleanModalEnv({}, async () => {
    assert.equal(getModalProxyBaseUrl(), '');
    assert.equal(modalProxyProvider.baseUrl, '');
    assert.equal(isModalProxyPlaceholderUrl(MODAL_PROXY_TEMPLATE_URL), true);
    assert.equal(isModalProxyPlaceholderUrl('http://alice--ep-test.us-west.modal.direct/v1'), true);

    assert.throws(
      () => modalProxyProvider.getHeaders(),
      /MODAL_PROXY_ENDPOINT is not configured/
    );

    const models = await modalProxyProvider.getModels();
    assert.ok(models.some((m) => m.id === MODAL_PROXY_DEFAULT_MODEL));
    assert.equal(
      models.some((m) => /nbiish--/i.test(m.id)),
      false,
      'unconfigured fallback models must never include a personal workspace hostname'
    );
  });

  withCleanModalEnv({ MODAL_PROXY_ENDPOINT: MODAL_PROXY_TEMPLATE_URL }, () => {
    assert.equal(getModalProxyBaseUrl(), '');
    assert.equal(modalProxyProvider.baseUrl, '');
  });
});

test('modal-proxy resolves user-supplied endpoint URL and proxy tokens dynamically', () => {
  withCleanModalEnv(
    {
      MODAL_PROXY_ENDPOINT: 'https://alice--ep-deepseek-v4-1-flash-1214-server.us-west.modal.direct/v1/chat/completions/',
      LOCALROUTER_MODAL_PROXY_TOKEN_ID: 'wk-alice-id',
      LOCALROUTER_MODAL_PROXY_TOKEN_SECRET: 'ws-alice-secret',
      MODAL_SESSION_ID: 'sess-123'
    },
    () => {
      assert.equal(
        getModalProxyBaseUrl(),
        'https://alice--ep-deepseek-v4-1-flash-1214-server.us-west.modal.direct/v1'
      );
      assert.equal(
        modalProxyProvider.baseUrl,
        'https://alice--ep-deepseek-v4-1-flash-1214-server.us-west.modal.direct/v1'
      );
      assert.equal(getModalProxyApiKey(), 'wk-alice-id.ws-alice-secret');

      const headers = modalProxyProvider.getHeaders();
      assert.equal(headers.Authorization, 'Bearer wk-alice-id.ws-alice-secret');
      assert.equal(headers['Modal-Session-ID'], 'sess-123');
    }
  );
});

test('shipped registry, catalog, and Providers UI use DeepSeek-V4.1-Flash-1214 template with no personal host', () => {
  const row = PROVIDER_REGISTRY.find((entry) => entry.name === 'modal-proxy');
  assert.ok(row, 'modal-proxy must be present in PROVIDER_REGISTRY');
  assert.equal(row.endpoint, MODAL_PROXY_TEMPLATE_URL);
  assert.equal(/nbiish--/i.test(row.endpoint), false);
  assert.equal(/nbiish--/i.test(row.note || ''), false);

  const catalog = PROVIDER_MODEL_REGISTRY['modal-proxy'] || [];
  assert.ok(
    catalog.some((m) => m.id === 'deepseek-ai/DeepSeek-V4.1-Flash-1214'),
    'modal-proxy catalog must advertise deepseek-ai/DeepSeek-V4.1-Flash-1214'
  );
  assert.equal(
    catalog.some((m) => /nbiish--/i.test(m.id)),
    false,
    'modal-proxy catalog must not ship a personal workspace hostname'
  );

  const html = renderProvidersPage({ defaultFallbackModelsText: '' });
  assert.ok(html.includes('DeepSeek-V4.1-Flash-1214'));
  assert.ok(html.includes('&lt;your-workspace&gt;--ep-deepseek-v4-1-flash-1214-server.us-west.modal.direct'));
  assert.equal(/nbiish--/i.test(html), false);
});
