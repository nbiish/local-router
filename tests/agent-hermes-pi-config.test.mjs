import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import {
  syncPiHarnessConfig,
  readPiHarnessState,
  PI_DEFAULT_MODEL
} from '../build/agent-pi-config.js';
import {
  hermesHomeDir,
  syncHermesHarnessConfig,
  readHermesHarnessState,
  upsertHermesConfigYaml,
  removeManagedHermesProvider,
  HERMES_MANAGED_MARKER
} from '../build/agent-hermes-config.js';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('syncPiHarnessConfig merges local-router provider, preserves other providers, and cleans up on disable', () => {
  const piDir = makeTempDir('lr-pi-');
  const modelsPath = path.join(piDir, 'models.json');
  fs.writeFileSync(
    modelsPath,
    JSON.stringify({
      providers: {
        zenmux: {
          baseUrl: 'https://zenmux.ai/api/v1',
          api: 'openai-completions',
          models: [{ id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4 Pro' }]
        }
      }
    }, null, 2),
    'utf8'
  );

  const enabled = syncPiHarnessConfig({
    enabled: true,
    model: 'zai-glm-5.3-flash',
    baseUrl: 'http://127.0.0.1:11434',
    piAgentDir: piDir
  });
  assert.ok(enabled.ok, enabled.error);
  assert.equal(enabled.changed, true);

  const parsed = JSON.parse(fs.readFileSync(modelsPath, 'utf8'));
  assert.ok(parsed.providers.zenmux, 'unrelated providers must survive');
  assert.equal(parsed.providers['local-router'].baseUrl, 'http://127.0.0.1:11434/v1');
  assert.equal(parsed.providers['local-router'].apiKey, 'local-router');
  assert.deepEqual(
    parsed.providers['local-router'].models.map((m) => m.id),
    ['zai-glm-5.3-flash', PI_DEFAULT_MODEL]
  );

  const state = readPiHarnessState({ piAgentDir: piDir, baseUrl: 'http://127.0.0.1:11434' });
  assert.equal(state.providerState, 'present');
  assert.equal(state.hasFallbackRoute, true);

  // Idempotent re-sync reports changed: false
  const again = syncPiHarnessConfig({
    enabled: true,
    model: 'zai-glm-5.3-flash',
    baseUrl: 'http://127.0.0.1:11434',
    piAgentDir: piDir
  });
  assert.ok(again.ok);
  assert.equal(again.changed, false);

  const disabled = syncPiHarnessConfig({
    enabled: false,
    model: PI_DEFAULT_MODEL,
    baseUrl: 'http://127.0.0.1:11434',
    piAgentDir: piDir
  });
  assert.ok(disabled.ok);
  const afterDisable = JSON.parse(fs.readFileSync(modelsPath, 'utf8'));
  assert.equal(afterDisable.providers['local-router'], undefined);
  assert.ok(afterDisable.providers.zenmux, 'zenmux must survive disable');

  fs.rmSync(piDir, { recursive: true, force: true });
});

test('syncPiHarnessConfig rejects non-loopback baseUrl and malformed model ids', () => {
  const piDir = makeTempDir('lr-pi-reject-');
  const badUrl = syncPiHarnessConfig({
    enabled: true,
    model: PI_DEFAULT_MODEL,
    baseUrl: 'https://evil.example.com',
    piAgentDir: piDir
  });
  assert.equal(badUrl.ok, false);
  assert.match(String(badUrl.error || ''), /loopback/);

  const badModel = syncPiHarnessConfig({
    enabled: true,
    model: 'bad\nmodel',
    baseUrl: 'http://127.0.0.1:11434',
    piAgentDir: piDir
  });
  assert.equal(badModel.ok, false);
  fs.rmSync(piDir, { recursive: true, force: true });
});

test('syncPiHarnessConfig applies live modelSpecsById limits when provided', () => {
  const piDir = makeTempDir('lr-pi-specs-');
  const modelsPath = path.join(piDir, 'models.json');
  const synced = syncPiHarnessConfig({
    enabled: true,
    model: PI_DEFAULT_MODEL,
    baseUrl: 'http://127.0.0.1:11434',
    piAgentDir: piDir,
    modelSpecsById: {
      [PI_DEFAULT_MODEL]: {
        contextWindow: 1048576,
        maxTokens: 65536,
        reasoning: true,
        supportsImages: true
      }
    }
  });
  assert.ok(synced.ok, synced.error);
  const parsed = JSON.parse(fs.readFileSync(modelsPath, 'utf8'));
  const model = parsed.providers['local-router'].models.find((m) => m.id === PI_DEFAULT_MODEL);
  assert.ok(model);
  assert.equal(model.contextWindow, 1048576);
  assert.equal(model.maxTokens, 65536);
  assert.equal(model.reasoning, true);
  assert.deepEqual(model.input, ['text', 'image']);
  fs.rmSync(piDir, { recursive: true, force: true });
});

test('hermesHomeDir honors HERMES_HOME and platform defaults', () => {
  const prev = process.env.HERMES_HOME;
  try {
    process.env.HERMES_HOME = '/tmp/custom-hermes-home';
    assert.equal(hermesHomeDir(), path.resolve('/tmp/custom-hermes-home'));
    delete process.env.HERMES_HOME;
    const resolved = hermesHomeDir();
    assert.ok(resolved.endsWith('hermes') || resolved.endsWith('.hermes'));
  } finally {
    if (prev === undefined) delete process.env.HERMES_HOME;
    else process.env.HERMES_HOME = prev;
  }
});

test('upsertHermesConfigYaml preserves existing providers and comments while updating local-router', () => {
  const existing = [
    '# operator comment',
    'model:',
    '  default: mimo-v2.6-pro',
    '  provider: xiaomi-mimo-code-plan',
    'providers:',
    '  xiaomi-mimo-code-plan:',
    '    name: Xiaomi',
    '    model: mimo-v2.6-pro',
    '  local-router:',
    '    base_url: http://127.0.0.1:9999/v1',
    '    model: old-model',
    'agent:',
    '  verbose: false',
    ''
  ].join('\n');

  const updated = upsertHermesConfigYaml(existing, {
    v1BaseUrl: 'http://127.0.0.1:11434/v1',
    model: 'local-router/fallback-models',
    setDefaultModel: false
  });

  assert.match(updated, /# operator comment/);
  assert.match(updated, /provider: xiaomi-mimo-code-plan/, 'root default provider must be preserved when setDefaultModel=false');
  assert.match(updated, /xiaomi-mimo-code-plan:/);
  assert.match(updated, /base_url: http:\/\/127\.0\.0\.1:11434\/v1/);
  assert.doesNotMatch(updated, /9999/);
  assert.match(updated, /agent:\n  verbose: false/);

  const removed = removeManagedHermesProvider(updated);
  assert.doesNotMatch(removed, new RegExp(HERMES_MANAGED_MARKER));
  assert.match(removed, /xiaomi-mimo-code-plan:/);
});

test('syncHermesHarnessConfig wires root config + context/consolidate profiles without altering unrelated profiles', () => {
  const home = makeTempDir('lr-hermes-');
  fs.writeFileSync(path.join(home, 'config.yaml'), 'model:\n  default: mimo-v2.6-pro\n  provider: xiaomi-mimo-code-plan\n', 'utf8');

  const ctxDir = path.join(home, 'profiles', 'context-elephant');
  const consDir = path.join(home, 'profiles', 'consolidate-goldfish');
  const otherDir = path.join(home, 'profiles', 'marketing-engineer');
  fs.mkdirSync(ctxDir, { recursive: true });
  fs.mkdirSync(consDir, { recursive: true });
  fs.mkdirSync(otherDir, { recursive: true });
  fs.writeFileSync(path.join(ctxDir, 'config.yaml'), 'model:\n  default: old\n  provider: zai\n', 'utf8');
  fs.writeFileSync(path.join(consDir, 'config.yaml'), 'model:\n  default: old\n  provider: xiaomi\n', 'utf8');
  fs.writeFileSync(path.join(otherDir, 'config.yaml'), 'model:\n  default: mimo-v2.6-pro\n  provider: xiaomi-mimo-code-plan\n', 'utf8');

  const res = syncHermesHarnessConfig({
    enabled: true,
    model: 'local-router/fallback-models',
    baseUrl: 'http://127.0.0.1:11434',
    syncProfiles: true,
    hermesHome: home
  });
  assert.ok(res.ok, res.error);
  assert.deepEqual(res.profilesUpdated.sort(), ['consolidate-goldfish', 'context-elephant']);

  const state = readHermesHarnessState({ hermesHome: home, baseUrl: 'http://127.0.0.1:11434' });
  assert.equal(state.providerPresent, true);
  assert.equal(state.defaultProvider, 'xiaomi-mimo-code-plan', 'root default provider stays intact');

  const ctxState = state.profiles.find((p) => p.name === 'context-elephant');
  assert.equal(ctxState?.defaultProvider, 'local-router');
  assert.equal(ctxState?.defaultModel, 'local-router/fallback-models');
  assert.equal(ctxState?.providerPresent, true);

  const otherState = state.profiles.find((p) => p.name === 'marketing-engineer');
  assert.equal(otherState?.defaultProvider, 'xiaomi-mimo-code-plan', 'non-context profile must remain untouched');
  assert.equal(otherState?.providerPresent, false);

  // Disabling Hermes removes managed providers.local-router from root AND context/consolidate profiles
  // AND restores the snapshotted native model blocks in synced profiles.
  const disabled = syncHermesHarnessConfig({
    enabled: false,
    model: 'local-router/fallback-models',
    baseUrl: 'http://127.0.0.1:11434',
    syncProfiles: true,
    hermesHome: home
  });
  assert.ok(disabled.ok, disabled.error);
  const stateAfterDisable = readHermesHarnessState({ hermesHome: home, baseUrl: 'http://127.0.0.1:11434' });
  assert.equal(stateAfterDisable.providerPresent, false);
  for (const [pName, expectedProvider] of [['context-elephant', 'zai'], ['consolidate-goldfish', 'xiaomi']]) {
    const pState = stateAfterDisable.profiles.find((p) => p.name === pName);
    assert.equal(pState?.providerPresent, false, `${pName} managed local-router block must be cleaned on disable`);
    assert.equal(pState?.defaultProvider, expectedProvider, `${pName} native provider must be restored on disable`);
    assert.equal(pState?.defaultModel, 'old', `${pName} native default model must be restored on disable`);
  }

  fs.rmSync(home, { recursive: true, force: true });
});

test('Hermes setDefaultModel snapshots native root model and restores on disable, plus cleans dangling local-router overrides', () => {
  const home = makeTempDir('lr-hermes-default-');
  const cfgPath = path.join(home, 'config.yaml');
  fs.writeFileSync(
    cfgPath,
    'model:\n  default: deepseek-v4-pro\n  provider: opencode\nproviders:\n  opencode:\n    name: opencode\n',
    'utf8'
  );

  const on = syncHermesHarnessConfig({
    enabled: true,
    model: 'local-router/fallback-models',
    baseUrl: 'http://127.0.0.1:11434',
    setDefaultModel: true,
    syncProfiles: false,
    hermesHome: home
  });
  assert.ok(on.ok, on.error);
  const activeState = readHermesHarnessState({ hermesHome: home, baseUrl: 'http://127.0.0.1:11434' });
  assert.equal(activeState.defaultProvider, 'local-router');
  assert.equal(activeState.defaultModel, 'local-router/fallback-models');

  const off = syncHermesHarnessConfig({
    enabled: false,
    model: 'local-router/fallback-models',
    baseUrl: 'http://127.0.0.1:11434',
    setDefaultModel: true,
    syncProfiles: false,
    hermesHome: home
  });
  assert.ok(off.ok, off.error);
  const restored = readHermesHarnessState({ hermesHome: home, baseUrl: 'http://127.0.0.1:11434' });
  assert.equal(restored.defaultProvider, 'opencode');
  assert.equal(restored.defaultModel, 'deepseek-v4-pro');
  assert.equal(restored.providerPresent, false);

  // Dangling legacy root model pointing at local-router with no snapshot gets cleaned on disable.
  fs.writeFileSync(
    cfgPath,
    'model:\n  default: local-router/fallback-models\n  provider: local-router\n  base_url: http://127.0.0.1:11434/v1\n  api_key: local-router\nproviders:\n  opencode:\n    name: opencode\n',
    'utf8'
  );
  assert.ok(readHermesHarnessState({ hermesHome: home }).unmanagedOverride.warnings.length >= 3);
  syncHermesHarnessConfig({
    enabled: false,
    model: 'local-router/fallback-models',
    baseUrl: 'http://127.0.0.1:11434',
    hermesHome: home
  });
  const cleaned = readHermesHarnessState({ hermesHome: home });
  assert.equal(cleaned.unmanagedOverride.warnings.length, 0);
  assert.match(fs.readFileSync(cfgPath, 'utf8'), /opencode:/);

  fs.rmSync(home, { recursive: true, force: true });
});

test('pi setDefaultModel snapshots native settings.json defaults, restores on disable, and cleans legacy ollama/local-router defaults', () => {
  const piDir = makeTempDir('lr-pi-settings-');
  const settingsPath = path.join(piDir, 'settings.json');
  fs.writeFileSync(
    settingsPath,
    JSON.stringify({
      defaultProvider: 'zenmux',
      defaultModel: 'deepseek/deepseek-v4-pro',
      defaultThinkingLevel: 'high'
    }, null, 2),
    'utf8'
  );

  const on = syncPiHarnessConfig({
    enabled: true,
    model: PI_DEFAULT_MODEL,
    baseUrl: 'http://127.0.0.1:11434',
    setDefaultModel: true,
    piAgentDir: piDir
  });
  assert.ok(on.ok, on.error);
  const activeSettings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  assert.equal(activeSettings.defaultProvider, 'local-router');
  assert.equal(activeSettings.defaultModel, PI_DEFAULT_MODEL);
  assert.equal(activeSettings.defaultThinkingLevel, 'high');

  const off = syncPiHarnessConfig({
    enabled: false,
    model: PI_DEFAULT_MODEL,
    baseUrl: 'http://127.0.0.1:11434',
    setDefaultModel: true,
    piAgentDir: piDir
  });
  assert.ok(off.ok, off.error);
  const restoredSettings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  assert.equal(restoredSettings.defaultProvider, 'zenmux');
  assert.equal(restoredSettings.defaultModel, 'deepseek/deepseek-v4-pro');
  assert.equal(restoredSettings.defaultThinkingLevel, 'high');

  // Legacy ollama + local-router/fallback-models in settings.json gets cleaned on disable.
  fs.writeFileSync(
    settingsPath,
    JSON.stringify({
      defaultProvider: 'ollama',
      defaultModel: 'local-router/fallback-models',
      defaultThinkingLevel: 'high'
    }, null, 2),
    'utf8'
  );
  assert.equal(readPiHarnessState({ piAgentDir: piDir }).unmanagedOverride.warnings.length, 2);
  syncPiHarnessConfig({
    enabled: false,
    model: PI_DEFAULT_MODEL,
    baseUrl: 'http://127.0.0.1:11434',
    piAgentDir: piDir
  });
  const cleanedSettings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  assert.equal(cleanedSettings.defaultProvider, undefined);
  assert.equal(cleanedSettings.defaultModel, undefined);
  assert.equal(cleanedSettings.defaultThinkingLevel, 'high');

  fs.rmSync(piDir, { recursive: true, force: true });
});
