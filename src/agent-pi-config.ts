import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  loadNativeSnapshots,
  resolveNativeSnapshotPath,
  saveNativeSnapshots
} from './agent-native-snapshots';

/**
 * Managed `pi` CLI wiring (`~/.pi/agent/models.json` + optional
 * `~/.pi/agent/settings.json` defaultProvider/defaultModel management).
 *
 * `pi` resolves custom OpenAI-compatible endpoints from `providers.<name>` in
 * `models.json`. Adding a `local-router` provider entry pointing at loopback
 * `http://127.0.0.1:<port>/v1` with the placeholder `"local-router"` apiKey
 * lets `pi --model local-router/fallback-models` (and any configured route/model)
 * resolve cleanly on Windows, macOS, and Linux without touching other providers
 * or overwriting existing keys.
 *
 * When `setDefaultModel` is enabled, Local Router also snapshots prior native
 * `defaultProvider` / `defaultModel` in `~/.pi/agent/settings.json` and points
 * pi's default at `local-router`. Toggling pi OFF removes `providers["local-router"]`
 * from `models.json`, restores the snapshotted native defaults, and cleans any
 * stale `local-router` / `ollama`+`local-router/*` overrides in `settings.json`.
 */

export const PI_PROVIDER_ID = 'local-router';
export const PI_DEFAULT_MODEL = 'local-router/fallback-models';

export type PiProviderState = 'present' | 'missing' | 'stale' | 'invalid';

export type PiUnmanagedOverride = {
  defaultProvider: string | null;
  defaultModel: string | null;
  warnings: string[];
};

export type PiHarnessState = {
  dir: string;
  modelsPath: string;
  settingsPath: string;
  providerState: PiProviderState;
  baseUrl: string | null;
  models: string[];
  hasFallbackRoute: boolean;
  settingsDefaultProvider: string | null;
  settingsDefaultModel: string | null;
  unmanagedOverride: PiUnmanagedOverride;
};

export type PiSyncResult = {
  ok: boolean;
  enabled: boolean;
  modelsPath: string;
  settingsPath: string;
  changed: boolean;
  cleanedOverrides: string[];
  error?: string;
};

export function piAgentDir(override?: string, homeDir?: string): string {
  const explicit = (override || process.env.PI_CODING_AGENT_DIR || '').trim();
  if (explicit) return path.resolve(explicit);
  return path.join(homeDir ? path.resolve(homeDir) : os.homedir(), '.pi', 'agent');
}

export function piModelsPath(override?: string): string {
  return path.join(piAgentDir(override), 'models.json');
}

export function piSettingsPath(override?: string): string {
  return path.join(piAgentDir(override), 'settings.json');
}

export function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

function normalizeLoopbackV1(baseUrl: string): string {
  const trimmed = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed || !isLoopbackUrl(trimmed)) {
    throw new Error(`pi local-router baseUrl must be a loopback URL, got: ${trimmed || '(empty)'}`);
  }
  return trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1`;
}

function validateModelId(model: string): string {
  const clean = String(model || '').trim();
  if (!clean || clean.length > 200 || /[\r\n]/.test(clean)) {
    throw new Error('pi model must be a single non-empty model id (200 chars max).');
  }
  return clean;
}

function isLocalRouterPiDefaults(provider: string | null, model: string | null): boolean {
  if (provider === PI_PROVIDER_ID) return true;
  if (model && model.startsWith('local-router/')) return true;
  return false;
}

export type PiModelSpecOverride = {
  contextWindow?: number;
  maxTokens?: number;
  reasoning?: boolean;
  supportsImages?: boolean;
};

function buildPiModelSpec(id: string, override?: PiModelSpecOverride) {
  const contextWindow = typeof override?.contextWindow === 'number' && Number.isFinite(override.contextWindow) && override.contextWindow > 0
    ? Math.trunc(override.contextWindow)
    : 1050000;
  const maxTokens = typeof override?.maxTokens === 'number' && Number.isFinite(override.maxTokens) && override.maxTokens > 0
    ? Math.trunc(override.maxTokens)
    : 131072;
  const reasoning = typeof override?.reasoning === 'boolean' ? override.reasoning : true;
  const input = override?.supportsImages === false ? ['text'] : ['text', 'image'];
  return {
    id,
    name: id,
    reasoning,
    input,
    contextWindow,
    maxTokens,
    thinkingLevelMap: {
      off: 'none',
      minimal: 'minimal',
      low: 'low',
      medium: 'medium',
      high: 'high',
      xhigh: null,
      max: null
    }
  };
}

function readPiSettingsDefaults(settingsPath: string): {
  defaultProvider: string | null;
  defaultModel: string | null;
  unmanagedOverride: PiUnmanagedOverride;
} {
  if (!fs.existsSync(settingsPath)) {
    return {
      defaultProvider: null,
      defaultModel: null,
      unmanagedOverride: { defaultProvider: null, defaultModel: null, warnings: [] }
    };
  }
  try {
    const raw = fs.readFileSync(settingsPath, 'utf8');
    const parsed = raw.trim() ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        defaultProvider: null,
        defaultModel: null,
        unmanagedOverride: { defaultProvider: null, defaultModel: null, warnings: [] }
      };
    }
    const defaultProvider = typeof parsed.defaultProvider === 'string' && parsed.defaultProvider.trim()
      ? parsed.defaultProvider.trim()
      : null;
    const defaultModel = typeof parsed.defaultModel === 'string' && parsed.defaultModel.trim()
      ? parsed.defaultModel.trim()
      : null;

    const warnings: string[] = [];
    const providerIsLocal = defaultProvider === PI_PROVIDER_ID || (defaultProvider === 'ollama' && Boolean(defaultModel && defaultModel.startsWith('local-router/')));
    const modelIsLocal = Boolean(defaultModel && defaultModel.startsWith('local-router/'));
    if (providerIsLocal) {
      warnings.push(`~/.pi/agent/settings.json sets defaultProvider = "${defaultProvider}" pointing at Local Router — clean or choose a native provider when pi Local Router wiring is OFF.`);
    }
    if (modelIsLocal) {
      warnings.push(`~/.pi/agent/settings.json sets defaultModel = "${defaultModel}".`);
    }

    return {
      defaultProvider,
      defaultModel,
      unmanagedOverride: {
        defaultProvider: providerIsLocal ? defaultProvider : null,
        defaultModel: modelIsLocal ? defaultModel : null,
        warnings
      }
    };
  } catch {
    return {
      defaultProvider: null,
      defaultModel: null,
      unmanagedOverride: { defaultProvider: null, defaultModel: null, warnings: [] }
    };
  }
}

export function readPiHarnessState(opts?: {
  piAgentDir?: string;
  homeDir?: string;
  baseUrl?: string;
}): PiHarnessState {
  const dir = piAgentDir(opts?.piAgentDir, opts?.homeDir);
  const modelsPath = path.join(dir, 'models.json');
  const settingsPath = path.join(dir, 'settings.json');
  const expectedV1 = opts?.baseUrl ? `${opts.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')}/v1` : null;
  const settingsInfo = readPiSettingsDefaults(settingsPath);

  if (!fs.existsSync(modelsPath)) {
    return {
      dir,
      modelsPath,
      settingsPath,
      providerState: 'missing',
      baseUrl: null,
      models: [],
      hasFallbackRoute: false,
      settingsDefaultProvider: settingsInfo.defaultProvider,
      settingsDefaultModel: settingsInfo.defaultModel,
      unmanagedOverride: settingsInfo.unmanagedOverride
    };
  }

  try {
    const raw = fs.readFileSync(modelsPath, 'utf8');
    const parsed = raw.trim() ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        dir,
        modelsPath,
        settingsPath,
        providerState: 'invalid',
        baseUrl: null,
        models: [],
        hasFallbackRoute: false,
        settingsDefaultProvider: settingsInfo.defaultProvider,
        settingsDefaultModel: settingsInfo.defaultModel,
        unmanagedOverride: settingsInfo.unmanagedOverride
      };
    }
    const providers = (parsed as Record<string, any>).providers;
    const entry = providers && typeof providers === 'object' ? providers[PI_PROVIDER_ID] : null;
    if (!entry || typeof entry !== 'object') {
      return {
        dir,
        modelsPath,
        settingsPath,
        providerState: 'missing',
        baseUrl: null,
        models: [],
        hasFallbackRoute: false,
        settingsDefaultProvider: settingsInfo.defaultProvider,
        settingsDefaultModel: settingsInfo.defaultModel,
        unmanagedOverride: settingsInfo.unmanagedOverride
      };
    }
    const entryBaseUrl = typeof entry.baseUrl === 'string' ? entry.baseUrl.trim() : null;
    const models = Array.isArray(entry.models)
      ? entry.models
          .map((m: any) => (m && typeof m.id === 'string' ? m.id.trim() : ''))
          .filter(Boolean)
      : [];
    const hasFallbackRoute = models.includes(PI_DEFAULT_MODEL);
    const baseOk = Boolean(entryBaseUrl && isLoopbackUrl(entryBaseUrl) && (!expectedV1 || entryBaseUrl.replace(/\/+$/, '') === expectedV1));
    const providerState: PiProviderState = baseOk && models.length > 0 ? 'present' : 'stale';

    return {
      dir,
      modelsPath,
      settingsPath,
      providerState,
      baseUrl: entryBaseUrl,
      models,
      hasFallbackRoute,
      settingsDefaultProvider: settingsInfo.defaultProvider,
      settingsDefaultModel: settingsInfo.defaultModel,
      unmanagedOverride: settingsInfo.unmanagedOverride
    };
  } catch {
    return {
      dir,
      modelsPath,
      settingsPath,
      providerState: 'invalid',
      baseUrl: null,
      models: [],
      hasFallbackRoute: false,
      settingsDefaultProvider: settingsInfo.defaultProvider,
      settingsDefaultModel: settingsInfo.defaultModel,
      unmanagedOverride: settingsInfo.unmanagedOverride
    };
  }
}

function writeJsonAtomic(filePath: string, payload: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Windows NTFS ignores POSIX mode bits; safe to ignore.
  }
}

function loadJsonObject(filePath: string): Record<string, any> | null {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf8');
  if (!raw.trim()) return {};
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${filePath} is not a JSON object.`);
  }
  return parsed as Record<string, any>;
}

/**
 * Reconcile `~/.pi/agent/models.json` (and optionally `settings.json`) with
 * Local Router's `pi` harness toggle. Preserves every non-`local-router`
 * provider in `models.json` and every unrelated key in `settings.json`.
 */
export function syncPiHarnessConfig(opts: {
  enabled: boolean;
  model: string;
  baseUrl: string;
  setDefaultModel?: boolean;
  piAgentDir?: string;
  homeDir?: string;
  snapshotPath?: string;
  modelSpecsById?: Record<string, PiModelSpecOverride | undefined>;
}): PiSyncResult {
  const dir = piAgentDir(opts.piAgentDir, opts.homeDir);
  const modelsPath = path.join(dir, 'models.json');
  const settingsPath = path.join(dir, 'settings.json');
  const snapshotFilePath = resolveNativeSnapshotPath({
    snapshotPath: opts.snapshotPath,
    homeDir: opts.homeDir,
    isolatedDir: opts.piAgentDir
  });

  const result: PiSyncResult = {
    ok: true,
    enabled: Boolean(opts.enabled),
    modelsPath,
    settingsPath,
    changed: false,
    cleanedOverrides: []
  };

  try {
    const snapshots = loadNativeSnapshots(snapshotFilePath);

    if (!opts.enabled) {
      if (fs.existsSync(modelsPath)) {
        const doc = loadJsonObject(modelsPath);
        if (doc && doc.providers && typeof doc.providers === 'object' && Object.prototype.hasOwnProperty.call(doc.providers, PI_PROVIDER_ID)) {
          delete doc.providers[PI_PROVIDER_ID];
          writeJsonAtomic(modelsPath, doc);
          result.changed = true;
        }
      }

      if (fs.existsSync(settingsPath)) {
        const settingsDoc = loadJsonObject(settingsPath);
        if (settingsDoc) {
          const before = JSON.stringify(settingsDoc);
          const snap = snapshots.pi || null;
          if (snap) {
            if (snap.hadDefaultProvider && snap.defaultProvider) {
              settingsDoc.defaultProvider = snap.defaultProvider;
            } else {
              delete settingsDoc.defaultProvider;
            }
            if (snap.hadDefaultModel && snap.defaultModel) {
              settingsDoc.defaultModel = snap.defaultModel;
            } else {
              delete settingsDoc.defaultModel;
            }
            result.cleanedOverrides.push('settings.restored');
          } else {
            const curProv = typeof settingsDoc.defaultProvider === 'string' ? settingsDoc.defaultProvider.trim() : null;
            const curModel = typeof settingsDoc.defaultModel === 'string' ? settingsDoc.defaultModel.trim() : null;
            if (curProv === PI_PROVIDER_ID || (curProv === 'ollama' && Boolean(curModel && curModel.startsWith('local-router/')))) {
              delete settingsDoc.defaultProvider;
              result.cleanedOverrides.push('defaultProvider');
            }
            if (curModel && curModel.startsWith('local-router/')) {
              delete settingsDoc.defaultModel;
              result.cleanedOverrides.push('defaultModel');
            }
          }
          if (JSON.stringify(settingsDoc) !== before) {
            writeJsonAtomic(settingsPath, settingsDoc);
            result.changed = true;
          }
        }
      }

      if (snapshots.pi) {
        delete snapshots.pi;
        saveNativeSnapshots(snapshotFilePath, snapshots);
      }
      return result;
    }

    const model = validateModelId(opts.model);
    const v1BaseUrl = normalizeLoopbackV1(opts.baseUrl);

    let doc: Record<string, any> = {};
    if (fs.existsSync(modelsPath)) {
      const loaded = loadJsonObject(modelsPath);
      if (loaded) doc = loaded;
    }

    if (!doc.providers || typeof doc.providers !== 'object' || Array.isArray(doc.providers)) {
      doc.providers = {};
    }

    const desiredIds = model === PI_DEFAULT_MODEL ? [model] : [model, PI_DEFAULT_MODEL];
    const nextProvider = {
      baseUrl: v1BaseUrl,
      api: 'openai-completions',
      apiKey: 'local-router',
      models: desiredIds.map((id) => buildPiModelSpec(id, opts.modelSpecsById?.[id]))
    };

    const existingJson = JSON.stringify(doc.providers[PI_PROVIDER_ID] ?? null);
    const nextJson = JSON.stringify(nextProvider);
    if (existingJson !== nextJson) {
      doc.providers[PI_PROVIDER_ID] = nextProvider;
      writeJsonAtomic(modelsPath, doc);
      result.changed = true;
    }

    const setDefaultModel = Boolean(opts.setDefaultModel);
    if (setDefaultModel) {
      const settingsDoc = (fs.existsSync(settingsPath) ? loadJsonObject(settingsPath) : null) || {};
      const before = JSON.stringify(settingsDoc);
      if (!snapshots.pi) {
        const curProv = typeof settingsDoc.defaultProvider === 'string' && settingsDoc.defaultProvider.trim()
          ? settingsDoc.defaultProvider.trim()
          : null;
        const curModel = typeof settingsDoc.defaultModel === 'string' && settingsDoc.defaultModel.trim()
          ? settingsDoc.defaultModel.trim()
          : null;
        const provIsNative = Boolean(curProv && !isLocalRouterPiDefaults(curProv, curModel) && !(curProv === 'ollama' && curModel?.startsWith('local-router/')));
        const modelIsNative = Boolean(curModel && !curModel.startsWith('local-router/'));
        snapshots.pi = {
          hadDefaultProvider: provIsNative,
          defaultProvider: provIsNative ? curProv : null,
          hadDefaultModel: modelIsNative,
          defaultModel: modelIsNative ? curModel : null,
          capturedAt: new Date().toISOString()
        };
        saveNativeSnapshots(snapshotFilePath, snapshots);
      }
      settingsDoc.defaultProvider = PI_PROVIDER_ID;
      settingsDoc.defaultModel = model;
      if (JSON.stringify(settingsDoc) !== before) {
        writeJsonAtomic(settingsPath, settingsDoc);
        result.changed = true;
      }
    } else if (snapshots.pi && fs.existsSync(settingsPath)) {
      // Transitioning from setDefaultModel=true -> false: restore prior native defaults.
      const settingsDoc = loadJsonObject(settingsPath);
      if (settingsDoc) {
        const before = JSON.stringify(settingsDoc);
        if (snapshots.pi.hadDefaultProvider && snapshots.pi.defaultProvider) {
          settingsDoc.defaultProvider = snapshots.pi.defaultProvider;
        } else {
          delete settingsDoc.defaultProvider;
        }
        if (snapshots.pi.hadDefaultModel && snapshots.pi.defaultModel) {
          settingsDoc.defaultModel = snapshots.pi.defaultModel;
        } else {
          delete settingsDoc.defaultModel;
        }
        if (JSON.stringify(settingsDoc) !== before) {
          writeJsonAtomic(settingsPath, settingsDoc);
          result.changed = true;
        }
      }
      delete snapshots.pi;
      saveNativeSnapshots(snapshotFilePath, snapshots);
    }

    return result;
  } catch (error: any) {
    return {
      ...result,
      ok: false,
      error: error?.message || String(error)
    };
  }
}
