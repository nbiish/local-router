import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { isLoopbackUrl } from './agent-pi-config';
import { isLocalRouterPlaceholderToken } from './agent-env-sync';
import {
  loadNativeSnapshots,
  resolveNativeSnapshotPath,
  saveNativeSnapshots,
  type HermesModelSnapshot
} from './agent-native-snapshots';

/**
 * Managed Hermes Agent config wiring (`config.yaml` + context/consolidation profiles).
 *
 * Hermes stores its root home at:
 *   - `$HERMES_HOME` when explicitly set
 *   - `%LOCALAPPDATA%\hermes` on Windows
 *   - `~/.hermes` on macOS/Linux/WSL
 *
 * Zero external YAML dependencies are used here so `local-router` stays lean.
 * Only `providers.local-router` (and `model:` when `setDefaultModel` or
 * `syncProfiles` is active) is managed; `.env`, `auth.json`, other providers,
 * and operator profiles remain untouched. Prior native `model:` blocks are
 * snapshotted before Local Router replaces them and automatically restored when
 * Hermes shimming is disabled.
 */

export const HERMES_PROVIDER_ID = 'local-router';
export const HERMES_MANAGED_MARKER = '# local-router managed';
export const HERMES_DEFAULT_MODEL = 'local-router/fallback-models';

export type HermesUnmanagedOverride = {
  provider: string | null;
  model: string | null;
  loopbackBaseUrl: string | null;
  placeholderApiKey: boolean;
  warnings: string[];
};

export type HermesProfileStatus = {
  name: string;
  configPath: string;
  providerPresent: boolean;
  baseUrl: string | null;
  defaultProvider: string | null;
  defaultModel: string | null;
  isContextProfile: boolean;
};

export type HermesHarnessState = {
  home: string;
  configPath: string;
  exists: boolean;
  providerPresent: boolean;
  baseUrl: string | null;
  defaultProvider: string | null;
  defaultModel: string | null;
  defaultBaseUrl: string | null;
  unmanagedOverride: HermesUnmanagedOverride;
  profiles: HermesProfileStatus[];
};

export type HermesSyncResult = {
  ok: boolean;
  enabled: boolean;
  configPath: string;
  changed: boolean;
  profilesUpdated: string[];
  cleanedOverrides: string[];
  error?: string;
};

export function hermesHomeDir(override?: string, homeDir?: string): string {
  const explicit = (override || process.env.HERMES_HOME || '').trim();
  if (explicit) return path.resolve(explicit);
  const resolvedHome = homeDir ? path.resolve(homeDir) : os.homedir();
  if (process.platform === 'win32') {
    const localAppData = homeDir
      ? path.join(resolvedHome, 'AppData', 'Local')
      : ((process.env.LOCALAPPDATA || '').trim() || path.join(resolvedHome, 'AppData', 'Local'));
    return path.join(localAppData, 'hermes');
  }
  return path.join(resolvedHome, '.hermes');
}

export function hermesProfilesDir(homeOverride?: string): string {
  return path.join(hermesHomeDir(homeOverride), 'profiles');
}

export function isContextAgentProfile(name: string): boolean {
  return name.startsWith('context-') || name.startsWith('consolidate-');
}

function normalizeLoopbackV1(baseUrl: string): string {
  const trimmed = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed || !isLoopbackUrl(trimmed)) {
    throw new Error(`Hermes local-router base_url must be a loopback URL, got: ${trimmed || '(empty)'}`);
  }
  return trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1`;
}

function validateModelId(model: string): string {
  const clean = String(model || '').trim();
  if (!clean || clean.length > 200 || /[\r\n]/.test(clean)) {
    throw new Error('Hermes model must be a single non-empty model id (200 chars max).');
  }
  return clean;
}

function yamlScalar(value: string): string {
  if (/^[A-Za-z0-9_./:-]+$/.test(value) && !['true', 'false', 'null', '~'].includes(value.toLowerCase())) {
    return value;
  }
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function unquoteYaml(raw: string): string {
  const trimmed = raw.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function findTopLevelBlock(lines: string[], key: string): { start: number; end: number } | null {
  const headerRe = new RegExp(`^${key}:\\s*(?:#.*)?$`);
  const start = lines.findIndex((line) => headerRe.test(line));
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end];
    if (/^\S/.test(line) && !line.startsWith('#')) break;
    end += 1;
  }
  return { start, end };
}

function findSubBlock(lines: string[], parentStart: number, parentEnd: number, subKey: string, indent = 2): { start: number; end: number } | null {
  const prefix = ' '.repeat(indent);
  const re = new RegExp(`^${prefix}${subKey}:\\s*(?:#.*)?$`);
  for (let i = parentStart + 1; i < parentEnd; i += 1) {
    if (!re.test(lines[i])) continue;
    let end = i + 1;
    while (end < parentEnd) {
      const line = lines[end];
      if (!line.trim() || line.trim().startsWith('#')) {
        end += 1;
        continue;
      }
      const lead = line.match(/^ */)?.[0].length ?? 0;
      if (lead <= indent) break;
      end += 1;
    }
    return { start: i, end };
  }
  return null;
}

function extractSubKey(lines: string[], start: number, end: number, key: string): string | null {
  const re = new RegExp(`^\\s+${key}:\\s*(.+?)\\s*(?:#.*)?$`);
  for (let i = start + 1; i < end; i += 1) {
    const m = re.exec(lines[i]);
    if (m) return unquoteYaml(m[1]);
  }
  return null;
}

function inspectHermesModelBlock(text: string): {
  hasBlock: boolean;
  provider: string | null;
  defaultModel: string | null;
  baseUrl: string | null;
  apiMode: string | null;
  apiKey: string | null;
} {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const modelBlock = findTopLevelBlock(lines, 'model');
  if (!modelBlock) {
    return { hasBlock: false, provider: null, defaultModel: null, baseUrl: null, apiMode: null, apiKey: null };
  }
  return {
    hasBlock: true,
    provider: extractSubKey(lines, modelBlock.start, modelBlock.end, 'provider'),
    defaultModel: extractSubKey(lines, modelBlock.start, modelBlock.end, 'default'),
    baseUrl: extractSubKey(lines, modelBlock.start, modelBlock.end, 'base_url'),
    apiMode: extractSubKey(lines, modelBlock.start, modelBlock.end, 'api_mode'),
    apiKey: extractSubKey(lines, modelBlock.start, modelBlock.end, 'api_key')
  };
}

export function inspectHermesConfigYaml(text: string): {
  providerPresent: boolean;
  baseUrl: string | null;
  defaultProvider: string | null;
  defaultModel: string | null;
  defaultBaseUrl: string | null;
  unmanagedOverride: HermesUnmanagedOverride;
} {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const modelInfo = inspectHermesModelBlock(text);
  const defaultProvider = modelInfo.provider;
  const defaultModel = modelInfo.defaultModel;
  const defaultBaseUrl = modelInfo.baseUrl;

  const loopbackBaseUrl = defaultBaseUrl && isLoopbackUrl(defaultBaseUrl) ? defaultBaseUrl : null;
  const placeholderApiKey = isLocalRouterPlaceholderToken(modelInfo.apiKey);
  const warnings: string[] = [];
  if (defaultProvider === HERMES_PROVIDER_ID) {
    warnings.push('~/.hermes/config.yaml sets model.provider = "local-router" — clean or switch to a native provider when Hermes Local Router wiring is OFF.');
  }
  if (defaultModel && defaultModel.startsWith('local-router/')) {
    warnings.push(`~/.hermes/config.yaml sets model.default = "${defaultModel}".`);
  }
  if (loopbackBaseUrl) {
    warnings.push(`~/.hermes/config.yaml sets model.base_url = "${loopbackBaseUrl}".`);
  }
  if (placeholderApiKey) {
    warnings.push('~/.hermes/config.yaml sets a local-router placeholder model.api_key.');
  }

  const providersBlock = findTopLevelBlock(lines, 'providers');
  const lrBlock = providersBlock ? findSubBlock(lines, providersBlock.start, providersBlock.end, HERMES_PROVIDER_ID, 2) : null;
  const baseUrl = lrBlock ? extractSubKey(lines, lrBlock.start, lrBlock.end, 'base_url') : null;

  return {
    providerPresent: Boolean(baseUrl),
    baseUrl,
    defaultProvider,
    defaultModel,
    defaultBaseUrl,
    unmanagedOverride: {
      provider: defaultProvider === HERMES_PROVIDER_ID ? defaultProvider : null,
      model: defaultModel && defaultModel.startsWith('local-router/') ? defaultModel : null,
      loopbackBaseUrl,
      placeholderApiKey,
      warnings
    }
  };
}

function captureHermesModelSnapshot(text: string): HermesModelSnapshot | null {
  const info = inspectHermesModelBlock(text);
  if (!info.hasBlock) {
    return {
      hadModelBlock: false,
      provider: null,
      defaultModel: null,
      baseUrl: null,
      apiMode: null,
      capturedAt: new Date().toISOString()
    };
  }
  const pointsAtLocalRouter =
    info.provider === HERMES_PROVIDER_ID ||
    Boolean(info.defaultModel && info.defaultModel.startsWith('local-router/')) ||
    Boolean(info.baseUrl && isLoopbackUrl(info.baseUrl));
  if (pointsAtLocalRouter) {
    return null;
  }
  // Never persist api_key in snapshots — only non-secret provider/model metadata.
  return {
    hadModelBlock: true,
    provider: info.provider,
    defaultModel: info.defaultModel,
    baseUrl: info.baseUrl,
    apiMode: info.apiMode,
    capturedAt: new Date().toISOString()
  };
}

/**
 * Restore a snapshotted native `model:` block or surgically strip dangling
 * `local-router` keys from `model:` when Hermes shimming is turned OFF.
 */
export function restoreOrCleanHermesModelBlock(
  existingText: string,
  snapshot?: HermesModelSnapshot | null
): { text: string; cleaned: string[] } {
  const normalized = existingText.replace(/\r\n/g, '\n');
  const lines = normalized ? normalized.split('\n') : [];
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  const modelBlock = findTopLevelBlock(lines, 'model');
  const cleaned: string[] = [];

  if (snapshot) {
    if (!snapshot.hadModelBlock) {
      if (modelBlock) {
        let removeEnd = modelBlock.end;
        while (removeEnd > modelBlock.start + 1 && !lines[removeEnd - 1].trim()) removeEnd -= 1;
        lines.splice(modelBlock.start, removeEnd - modelBlock.start);
        cleaned.push('model');
      }
      return { text: lines.length > 0 ? `${lines.join('\n')}\n` : '', cleaned };
    }

    const restoredLines = ['model:'];
    if (snapshot.defaultModel) restoredLines.push(`  default: ${yamlScalar(snapshot.defaultModel)}`);
    if (snapshot.provider) restoredLines.push(`  provider: ${yamlScalar(snapshot.provider)}`);
    if (snapshot.baseUrl) restoredLines.push(`  base_url: ${yamlScalar(snapshot.baseUrl)}`);
    if (snapshot.apiMode) restoredLines.push(`  api_mode: ${yamlScalar(snapshot.apiMode)}`);

    if (modelBlock) {
      let replaceEnd = modelBlock.end;
      while (replaceEnd > modelBlock.start + 1 && !lines[replaceEnd - 1].trim()) replaceEnd -= 1;
      lines.splice(modelBlock.start, replaceEnd - modelBlock.start, ...restoredLines);
    } else {
      lines.unshift(...restoredLines, ...(lines.length > 0 ? [''] : []));
    }
    cleaned.push('model.restored');
    return { text: `${lines.join('\n')}\n`, cleaned };
  }

  if (!modelBlock) {
    return { text: existingText, cleaned };
  }

  const info = inspectHermesModelBlock(existingText);
  const isLocalRouterModel =
    info.provider === HERMES_PROVIDER_ID ||
    Boolean(info.defaultModel && info.defaultModel.startsWith('local-router/')) ||
    Boolean(info.baseUrl && isLoopbackUrl(info.baseUrl)) ||
    isLocalRouterPlaceholderToken(info.apiKey);

  if (!isLocalRouterModel) {
    return { text: existingText, cleaned };
  }

  let bodyEnd = modelBlock.end;
  while (bodyEnd > modelBlock.start + 1 && !lines[bodyEnd - 1].trim()) bodyEnd -= 1;
  const keptBody: string[] = [];
  for (let i = modelBlock.start + 1; i < bodyEnd; i += 1) {
    const line = lines[i];
    const providerMatch = /^\s+provider:\s*(.+?)\s*(?:#.*)?$/.exec(line);
    if (providerMatch && unquoteYaml(providerMatch[1]) === HERMES_PROVIDER_ID) {
      cleaned.push('model.provider');
      continue;
    }
    const defaultMatch = /^\s+default:\s*(.+?)\s*(?:#.*)?$/.exec(line);
    if (defaultMatch && unquoteYaml(defaultMatch[1]).startsWith('local-router/')) {
      cleaned.push('model.default');
      continue;
    }
    const baseMatch = /^\s+base_url:\s*(.+?)\s*(?:#.*)?$/.exec(line);
    if (baseMatch && isLoopbackUrl(unquoteYaml(baseMatch[1]))) {
      cleaned.push('model.base_url');
      continue;
    }
    const keyMatch = /^\s+api_key:\s*(.+?)\s*(?:#.*)?$/.exec(line);
    if (keyMatch && isLocalRouterPlaceholderToken(unquoteYaml(keyMatch[1]))) {
      cleaned.push('model.api_key');
      continue;
    }
    keptBody.push(line);
  }

  if (cleaned.length === 0) {
    return { text: existingText, cleaned };
  }

  // If only `api_mode` or nothing meaningful remains after stripping all
  // local-router routing keys, drop the empty `model:` block cleanly.
  const hasRealSetting = keptBody.some((l) => {
    const trimmed = l.trim();
    return Boolean(trimmed) && !trimmed.startsWith('#') && !/^api_mode:/.test(trimmed);
  });
  if (hasRealSetting) {
    lines.splice(modelBlock.start + 1, bodyEnd - (modelBlock.start + 1), ...keptBody);
  } else {
    lines.splice(modelBlock.start, bodyEnd - modelBlock.start);
  }

  while (lines.length > 0 && lines[0].trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return {
    text: lines.length > 0 ? `${lines.join('\n')}\n` : '',
    cleaned
  };
}

function renderLocalRouterProviderLines(v1BaseUrl: string, model: string): string[] {
  return [
    `  ${HERMES_PROVIDER_ID}: ${HERMES_MANAGED_MARKER}`,
    '    name: Local Router',
    `    base_url: ${yamlScalar(v1BaseUrl)}`,
    '    api_key: local-router',
    `    model: ${yamlScalar(model)}`,
    '    discover_models: true',
    '    models:',
    `      ${yamlScalar(model)}: {}`
  ];
}

export function upsertHermesConfigYaml(
  existingText: string,
  opts: { v1BaseUrl: string; model: string; setDefaultModel: boolean }
): string {
  const normalized = existingText ? existingText.replace(/\r\n/g, '\n') : '';
  let lines = normalized ? normalized.split('\n') : [];
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  if (opts.setDefaultModel) {
    const modelBlock = findTopLevelBlock(lines, 'model');
    if (!modelBlock) {
      const insertion = ['model:', `  default: ${yamlScalar(opts.model)}`, `  provider: ${HERMES_PROVIDER_ID}`];
      lines = [...insertion, ...(lines.length ? [''] : []), ...lines];
    } else {
      let hasDefault = false;
      let hasProvider = false;
      for (let i = modelBlock.start + 1; i < modelBlock.end; i += 1) {
        if (/^\s{2}default:/.test(lines[i])) {
          lines[i] = `  default: ${yamlScalar(opts.model)}`;
          hasDefault = true;
        } else if (/^\s{2}provider:/.test(lines[i])) {
          lines[i] = `  provider: ${HERMES_PROVIDER_ID}`;
          hasProvider = true;
        }
      }
      const extras: string[] = [];
      if (!hasDefault) extras.push(`  default: ${yamlScalar(opts.model)}`);
      if (!hasProvider) extras.push(`  provider: ${HERMES_PROVIDER_ID}`);
      if (extras.length > 0) {
        lines.splice(modelBlock.start + 1, 0, ...extras);
      }
    }
  }

  const blockLines = renderLocalRouterProviderLines(opts.v1BaseUrl, opts.model);
  const providersBlock = findTopLevelBlock(lines, 'providers');
  if (!providersBlock) {
    if (lines.length > 0 && lines[lines.length - 1] !== '') lines.push('');
    lines.push('providers:', ...blockLines);
  } else {
    const lrBlock = findSubBlock(lines, providersBlock.start, providersBlock.end, HERMES_PROVIDER_ID, 2);
    if (lrBlock) {
      // Trim trailing blank lines inside the old sub-block so spacing stays tight.
      let replaceEnd = lrBlock.end;
      while (replaceEnd > lrBlock.start + 1 && !lines[replaceEnd - 1].trim()) {
        replaceEnd -= 1;
      }
      lines.splice(lrBlock.start, replaceEnd - lrBlock.start, ...blockLines);
    } else {
      let insertAt = providersBlock.end;
      while (insertAt > providersBlock.start + 1 && !lines[insertAt - 1].trim()) {
        insertAt -= 1;
      }
      lines.splice(insertAt, 0, ...blockLines);
    }
  }

  return `${lines.join('\n')}\n`;
}

export function removeManagedHermesProvider(existingText: string): string {
  const lines = existingText.replace(/\r\n/g, '\n').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  const providersBlock = findTopLevelBlock(lines, 'providers');
  if (!providersBlock) return existingText;
  const lrBlock = findSubBlock(lines, providersBlock.start, providersBlock.end, HERMES_PROVIDER_ID, 2);
  if (!lrBlock) return existingText;
  if (!lines[lrBlock.start].includes(HERMES_MANAGED_MARKER)) {
    // Operator-authored block without our marker — leave untouched.
    return existingText;
  }
  let removeEnd = lrBlock.end;
  while (removeEnd > lrBlock.start + 1 && !lines[removeEnd - 1].trim()) {
    removeEnd -= 1;
  }
  lines.splice(lrBlock.start, removeEnd - lrBlock.start);
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}

function writeTextAtomic(filePath: string, text: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, text, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Windows NTFS ignores POSIX chmod bits.
  }
}

export function readHermesHarnessState(opts?: {
  hermesHome?: string;
  homeDir?: string;
  baseUrl?: string;
}): HermesHarnessState {
  const home = hermesHomeDir(opts?.hermesHome, opts?.homeDir);
  const configPath = path.join(home, 'config.yaml');
  const exists = fs.existsSync(configPath);
  const rootText = exists ? fs.readFileSync(configPath, 'utf8') : '';
  const rootInfo = rootText ? inspectHermesConfigYaml(rootText) : {
    providerPresent: false,
    baseUrl: null,
    defaultProvider: null,
    defaultModel: null,
    defaultBaseUrl: null,
    unmanagedOverride: {
      provider: null,
      model: null,
      loopbackBaseUrl: null,
      placeholderApiKey: false,
      warnings: []
    }
  };

  const profiles: HermesProfileStatus[] = [];
  const profilesDir = path.join(home, 'profiles');
  if (fs.existsSync(profilesDir)) {
    try {
      const entries = fs.readdirSync(profilesDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
        const pCfg = path.join(profilesDir, entry.name, 'config.yaml');
        if (!fs.existsSync(pCfg)) continue;
        const pText = fs.readFileSync(pCfg, 'utf8');
        const info = inspectHermesConfigYaml(pText);
        profiles.push({
          name: entry.name,
          configPath: pCfg,
          providerPresent: info.providerPresent,
          baseUrl: info.baseUrl,
          defaultProvider: info.defaultProvider,
          defaultModel: info.defaultModel,
          isContextProfile: isContextAgentProfile(entry.name)
        });
      }
      profiles.sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      // Unreadable profiles dir — report empty list rather than crashing status.
    }
  }

  return {
    home,
    configPath,
    exists,
    ...rootInfo,
    profiles
  };
}

export function syncHermesHarnessConfig(opts: {
  enabled: boolean;
  model: string;
  baseUrl: string;
  syncProfiles?: boolean;
  setDefaultModel?: boolean;
  hermesHome?: string;
  homeDir?: string;
  snapshotPath?: string;
}): HermesSyncResult {
  const home = hermesHomeDir(opts.hermesHome, opts.homeDir);
  const configPath = path.join(home, 'config.yaml');
  const snapshotFilePath = resolveNativeSnapshotPath({
    snapshotPath: opts.snapshotPath,
    homeDir: opts.homeDir,
    isolatedDir: opts.hermesHome
  });

  const result: HermesSyncResult = {
    ok: true,
    enabled: Boolean(opts.enabled),
    configPath,
    changed: false,
    profilesUpdated: [],
    cleanedOverrides: []
  };

  try {
    const snapshots = loadNativeSnapshots(snapshotFilePath);
    let snapshotsDirty = false;

    if (!opts.enabled) {
      if (fs.existsSync(configPath)) {
        const existing = fs.readFileSync(configPath, 'utf8');
        let next = removeManagedHermesProvider(existing);
        const restored = restoreOrCleanHermesModelBlock(next, snapshots.hermes?.root || null);
        next = restored.text;
        result.cleanedOverrides.push(...restored.cleaned);
        if (next !== existing) {
          writeTextAtomic(configPath, next);
          result.changed = true;
        }
      }
      if (snapshots.hermes?.root) {
        delete snapshots.hermes.root;
        snapshotsDirty = true;
      }

      // Clean up managed `providers.local-router` entries and restore prior
      // native `model:` blocks from synced context-* / consolidate-* profiles.
      const profilesDir = path.join(home, 'profiles');
      if (fs.existsSync(profilesDir)) {
        const entries = fs.readdirSync(profilesDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory() || entry.name.startsWith('.') || !isContextAgentProfile(entry.name)) {
            continue;
          }
          const profileConfig = path.join(profilesDir, entry.name, 'config.yaml');
          if (!fs.existsSync(profileConfig)) continue;
          const existingProfile = fs.readFileSync(profileConfig, 'utf8');
          let nextProfile = removeManagedHermesProvider(existingProfile);
          const profileSnap = snapshots.hermes?.profiles?.[entry.name] || null;
          if (profileSnap) {
            nextProfile = restoreOrCleanHermesModelBlock(nextProfile, profileSnap).text;
            delete snapshots.hermes!.profiles![entry.name];
            snapshotsDirty = true;
          }
          if (nextProfile !== existingProfile) {
            writeTextAtomic(profileConfig, nextProfile);
            result.changed = true;
            result.profilesUpdated.push(entry.name);
          }
        }
      }
      if (snapshots.hermes && !snapshots.hermes.root && (!snapshots.hermes.profiles || Object.keys(snapshots.hermes.profiles).length === 0)) {
        delete snapshots.hermes;
        snapshotsDirty = true;
      }
      if (snapshotsDirty) saveNativeSnapshots(snapshotFilePath, snapshots);
      return result;
    }

    const model = validateModelId(opts.model);
    const v1BaseUrl = normalizeLoopbackV1(opts.baseUrl);
    const setRootDefault = Boolean(opts.setDefaultModel);

    const existingRoot = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : '';
    let workingRoot = existingRoot;
    if (setRootDefault) {
      if (!snapshots.hermes?.root) {
        const snap = captureHermesModelSnapshot(existingRoot);
        if (snap) {
          snapshots.hermes = snapshots.hermes || {};
          snapshots.hermes.root = snap;
          snapshotsDirty = true;
        }
      }
    } else if (snapshots.hermes?.root) {
      // Transitioning from setDefaultModel=true -> false: restore native root model.
      workingRoot = restoreOrCleanHermesModelBlock(workingRoot, snapshots.hermes.root).text;
      delete snapshots.hermes.root;
      snapshotsDirty = true;
    }

    const nextRoot = upsertHermesConfigYaml(workingRoot, {
      v1BaseUrl,
      model,
      setDefaultModel: setRootDefault
    });
    if (nextRoot !== existingRoot) {
      writeTextAtomic(configPath, nextRoot);
      result.changed = true;
    }

    if (opts.syncProfiles !== false) {
      const profilesDir = path.join(home, 'profiles');
      if (fs.existsSync(profilesDir)) {
        const entries = fs.readdirSync(profilesDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory() || entry.name.startsWith('.') || !isContextAgentProfile(entry.name)) {
            continue;
          }
          const profileConfig = path.join(profilesDir, entry.name, 'config.yaml');
          const existingProfile = fs.existsSync(profileConfig) ? fs.readFileSync(profileConfig, 'utf8') : '';
          if (!snapshots.hermes?.profiles?.[entry.name]) {
            const snap = captureHermesModelSnapshot(existingProfile);
            if (snap) {
              snapshots.hermes = snapshots.hermes || {};
              snapshots.hermes.profiles = snapshots.hermes.profiles || {};
              snapshots.hermes.profiles[entry.name] = snap;
              snapshotsDirty = true;
            }
          }
          const nextProfile = upsertHermesConfigYaml(existingProfile, {
            v1BaseUrl,
            model,
            setDefaultModel: true
          });
          if (nextProfile !== existingProfile) {
            writeTextAtomic(profileConfig, nextProfile);
            result.changed = true;
            result.profilesUpdated.push(entry.name);
          }
        }
      }
    }

    if (snapshotsDirty) saveNativeSnapshots(snapshotFilePath, snapshots);
    return result;
  } catch (error: any) {
    return {
      ...result,
      ok: false,
      error: error?.message || String(error)
    };
  }
}
