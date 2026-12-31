import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { isLocalRouterLoopbackUrl, isLocalRouterPlaceholderToken } from './agent-env-sync';
import {
  loadNativeSnapshots,
  resolveNativeSnapshotPath,
  saveNativeSnapshots,
  type CodexNativeSnapshot
} from './agent-native-snapshots';
import type { CodexRoutingMode } from './config-persistence';

/**
 * Managed Codex CLI wiring for the Agents page.
 *
 * Codex (0.134+ / 0.180+) reads `~/.codex/config.toml` for provider definitions
 * and top-level defaults, plus `~/.codex/<profile>.config.toml` for named
 * profile layers.
 *
 * Local Router supports two routing scopes when Codex interception is ON:
 *   1. `profile` (default): writes a fenced `[model_providers.local-router]`
 *      table (`wire_api = "responses"`, `requires_openai_auth = false`) and
 *      `~/.codex/local-router.config.toml`. Terminal `bin/codex` and
 *      `codex --profile local-router` route through Local Router while
 *      top-level `config.toml` stays clean for native ChatGPT / Orca OAuth.
 *   2. `global`: ALSO sets top-level `model_provider = "local-router"` and
 *      `model = "<selected>"` (snapshotting any prior native top-level values
 *      first) so Codex.app, Orca, IDEs, and direct binary launches route
 *      through Local Router too.
 *
 * Disabling interception removes the managed block & profile AND cleans any
 * Local Router / Ollama top-level overrides (`model_provider = "ollama"|"local-router"`,
 * `model = "local-router/..."`, `[shell_environment_policy.set]` placeholder
 * `OPENAI_API_KEY`), restoring any snapshotted native settings so native
 * ChatGPT / OpenAI OAuth subscriptions work immediately without hand-editing.
 */

export const CODEX_MANAGED_BEGIN =
  '# >>> local-router managed block — regenerate from /config/agents; edits inside are overwritten >>>';
export const CODEX_MANAGED_END = '# <<< local-router managed block <<<';

export const CODEX_PROFILE_FILENAME = 'local-router.config.toml';
export const CODEX_PROFILE_MARKER =
  '# local-router profile — regenerate from /config/agents; edits are overwritten';

export const CODEX_PROVIDER_ID = 'local-router';

export type CodexProviderBlockState = 'present' | 'missing' | 'conflict';
export type CodexProfileState = 'present' | 'missing' | 'stale';

export type CodexUnmanagedOverride = {
  modelProvider: string | null;
  model: string | null;
  placeholderApiKey: boolean;
  legacyWrapperPath: string | null;
  warnings: string[];
};

export type CodexHarnessState = {
  home: string;
  configPath: string;
  profilePath: string;
  providerBlock: CodexProviderBlockState;
  profile: CodexProfileState;
  profileModel: string | null;
  topLevelProvider: string | null;
  topLevelModel: string | null;
  unmanagedOverride: CodexUnmanagedOverride;
};

export type CodexSyncResult = {
  ok: boolean;
  enabled: boolean;
  routingMode: CodexRoutingMode;
  configPath: string;
  profilePath: string;
  changed: boolean;
  cleanedOverrides: string[];
  error?: string;
};

export function codexHomeDir(override?: string, homeDir?: string): string {
  const explicit = (override || process.env.CODEX_HOME || '').trim();
  if (explicit) return path.resolve(explicit);
  return path.join(homeDir ? path.resolve(homeDir) : os.homedir(), '.codex');
}

export function codexConfigPath(home?: string): string {
  return path.join(codexHomeDir(home), 'config.toml');
}

export function codexProfilePath(home?: string): string {
  return path.join(codexHomeDir(home), CODEX_PROFILE_FILENAME);
}

/** TOML basic string with the escapes TOML actually defines. */
export function tomlString(value: string): string {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ')}"`;
}

function unescapeTomlQuoted(raw: string): string {
  return raw.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
}

function isLocalRouterCodexProvider(value: string | null | undefined): boolean {
  if (!value) return false;
  return /^(ollama|local-router)$/i.test(value.trim());
}

function isLocalRouterCodexModel(value: string | null | undefined): boolean {
  if (!value) return false;
  return value.trim().startsWith('local-router/');
}

function normalizeLoopbackBase(baseUrl: string): string {
  const trimmed = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed || !isLocalRouterLoopbackUrl(trimmed)) {
    throw new Error(`Codex local-router baseUrl must be a loopback URL, got: ${trimmed || '(empty)'}`);
  }
  return trimmed.replace(/\/v1$/i, '');
}

function validateModelId(model: string): string {
  const clean = String(model || '').trim();
  if (!clean || clean.length > 200 || /[\r\n]/.test(clean)) {
    throw new Error('Codex model must be a single non-empty model id (200 chars max).');
  }
  return clean;
}

export function renderCodexProviderBlock(baseUrl: string): string {
  // Codex appends `/responses` (wire_api = responses) to base_url, so the
  // value must end in /v1. Setting `requires_openai_auth = false` lets Codex
  // CLI, Codex.app, and Orca talk to Local Router without requiring a fake
  // OPENAI_API_KEY env var or [shell_environment_policy.set].
  const normalized = baseUrl.replace(/\/+$/, '').replace(/\/v1$/i, '');
  return [
    CODEX_MANAGED_BEGIN,
    `[model_providers.${CODEX_PROVIDER_ID}]`,
    'name = "Local Router"',
    `base_url = ${tomlString(`${normalized}/v1`)}`,
    'wire_api = "responses"',
    'requires_openai_auth = false',
    CODEX_MANAGED_END,
    ''
  ].join('\n');
}

export function renderCodexProfileBlock(model: string): string {
  return [
    CODEX_PROFILE_MARKER,
    `model_provider = "${CODEX_PROVIDER_ID}"`,
    `model = ${tomlString(model)}`,
    ''
  ].join('\n');
}

function managedBlockRange(text: string): { begin: number; end: number } | null {
  const begin = text.indexOf(CODEX_MANAGED_BEGIN);
  const end = text.indexOf(CODEX_MANAGED_END);
  if (begin < 0 && end < 0) return null;
  if (begin < 0 || end < begin) {
    throw new Error('Codex config.toml has an incomplete Local Router managed block; repair the markers before enabling interception.');
  }
  return { begin, end: end + CODEX_MANAGED_END.length };
}

function stripManagedBlock(text: string): string {
  const range = managedBlockRange(text);
  if (!range) return text;
  return `${text.slice(0, range.begin)}${text.slice(range.end)}`;
}

/** True when an operator-defined `[model_providers.local-router]` exists outside our block. */
function hasForeignProviderTable(text: string): boolean {
  const outside = stripManagedBlock(text);
  return /^[ \t]*\[[ \t]*model_providers[ \t]*\.[ \t]*(?:"local-router"|local-router)[ \t]*\]/m.test(outside);
}

export function upsertManagedBlock(existing: string, block: string): string {
  const range = managedBlockRange(existing);
  const normalizedBlock = block.trim();
  if (range) {
    const before = existing.slice(0, range.begin).replace(/\s+$/, '');
    const after = existing.slice(range.end).replace(/^\s+/, '');
    return `${[before, normalizedBlock, after].filter(Boolean).join('\n\n')}\n`;
  }
  const trimmed = existing.replace(/\s+$/, '');
  if (!trimmed) return `${normalizedBlock}\n`;
  return `${trimmed}\n\n${normalizedBlock}\n`;
}

export function removeManagedBlock(existing: string): string {
  const range = managedBlockRange(existing);
  if (!range) return existing;
  const before = existing.slice(0, range.begin).replace(/\s+$/, '');
  const after = existing.slice(range.end).replace(/^\s+/, '');
  const joined = [before, after].filter((part) => part.length > 0).join('\n\n');
  return joined ? `${joined}\n` : '';
}

function parseTopLevelKeyValue(line: string, key: string): string | null {
  const dbl = new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*"((?:[^"\\\\]|\\\\.)*)"`).exec(line);
  if (dbl) return unescapeTomlQuoted(dbl[1]);
  const sgl = new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*'([^']*)'`).exec(line);
  if (sgl) return sgl[1];
  return null;
}

function parseTopLevelCodexKeys(configText: string): {
  modelProvider: string | null;
  model: string | null;
} {
  const outside = (() => {
    try {
      return stripManagedBlock(configText);
    } catch {
      return configText;
    }
  })();

  let modelProvider: string | null = null;
  let model: string | null = null;

  for (const rawLine of outside.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^\[[^\]]+\]/.test(line)) break;
    const mp = parseTopLevelKeyValue(line, 'model_provider');
    if (mp !== null) modelProvider = mp;
    const m = parseTopLevelKeyValue(line, 'model');
    if (m !== null) model = m;
  }

  return { modelProvider, model };
}

/**
 * Surgically set top-level `model_provider` and `model` in Codex `config.toml`
 * (before the first `[table]` header), preserving all comments, other top-level
 * settings, and every table section verbatim.
 */
export function setCodexTopLevelRouting(
  existing: string,
  opts: { modelProvider: string; model: string }
): string {
  const normalized = existing.replace(/\r\n/g, '\n');
  const lines = normalized ? normalized.split('\n') : [];
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  let firstTableIdx = lines.findIndex((raw) => /^[ \t]*\[/.test(raw));
  if (firstTableIdx < 0) firstTableIdx = lines.length;

  let providerLineIdx = -1;
  let modelLineIdx = -1;
  for (let i = 0; i < firstTableIdx; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (providerLineIdx < 0 && /^model_provider[ \t]*=/.test(trimmed)) {
      providerLineIdx = i;
    } else if (modelLineIdx < 0 && /^model[ \t]*=/.test(trimmed)) {
      modelLineIdx = i;
    }
  }

  const nextProviderLine = `model_provider = ${tomlString(opts.modelProvider)}`;
  const nextModelLine = `model = ${tomlString(opts.model)}`;

  if (providerLineIdx >= 0) {
    lines[providerLineIdx] = nextProviderLine;
  }
  if (modelLineIdx >= 0) {
    lines[modelLineIdx] = nextModelLine;
  }

  const insertions: string[] = [];
  if (providerLineIdx < 0) insertions.push(nextProviderLine);
  if (modelLineIdx < 0) insertions.push(nextModelLine);

  if (insertions.length > 0) {
    // Insert right before the first table header (or leading managed block),
    // leaving a single blank line before the table if one exists.
    let insertAt = firstTableIdx;
    while (insertAt > 0 && lines[insertAt - 1].trim() === '') {
      insertAt -= 1;
    }
    const needsBlankAfter = insertAt < lines.length && lines[insertAt].trim() !== '';
    lines.splice(insertAt, 0, ...insertions, ...(needsBlankAfter ? [''] : []));
  }

  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}

/**
 * Surgically remove Local Router / Ollama overrides from Codex `config.toml`
 * so native ChatGPT / OpenAI OAuth subscriptions work cleanly:
 *   - Top-level `model_provider = "ollama" | "local-router"` -> restored from
 *     snapshot if present, otherwise removed (Codex & Orca default to "openai").
 *   - Top-level `model = "local-router/..."` (or a model replaced in global
 *     mode when a snapshot exists) -> restored from snapshot or removed.
 *   - `[shell_environment_policy.set]` `OPENAI_API_KEY` when set to a Local
 *     Router placeholder (`local-router` / `local-router-localhost-no-auth`) ->
 *     removed (along with the table header ONLY if the table becomes empty).
 *
 * Unrelated top-level keys, tables, and real API keys are never touched.
 */
export function cleanCodexLocalRouterOverrides(
  existing: string,
  opts?: { restore?: CodexNativeSnapshot | null; removeManaged?: boolean }
): { text: string; cleaned: string[] } {
  const cleaned: string[] = [];
  let working = existing;
  if (opts?.removeManaged !== false) {
    try {
      const stripped = removeManagedBlock(working);
      if (stripped !== working) {
        working = stripped;
        cleaned.push('managed_provider_block');
      }
    } catch {
      // Preserve file if managed block markers are broken; caller handles error.
    }
  }

  const lines = working.replace(/\r\n/g, '\n').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  const restore = opts?.restore || null;
  const restoreProvider =
    restore?.hadModelProvider && restore.modelProvider && !isLocalRouterCodexProvider(restore.modelProvider)
      ? restore.modelProvider
      : null;
  const restoreModel =
    restore?.hadModel && restore.model && !isLocalRouterCodexModel(restore.model)
      ? restore.model
      : null;

  // Pass 1: Top-level section (before first `[table]` header)
  const outTop: string[] = [];
  let inTopLevel = true;
  let restoredProvider = false;
  let restoredModel = false;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (inTopLevel && /^\[[^\]]+\]/.test(trimmed)) {
      // Before transitioning into the first table, restore snapshot keys if they
      // were absent in the top-level section.
      if (restoreProvider && !restoredProvider) {
        outTop.push(`model_provider = ${tomlString(restoreProvider)}`);
        restoredProvider = true;
        cleaned.push('model_provider');
      }
      if (restoreModel && !restoredModel) {
        outTop.push(`model = ${tomlString(restoreModel)}`);
        restoredModel = true;
        cleaned.push('model');
      }
      inTopLevel = false;
    }

    if (inTopLevel && trimmed && !trimmed.startsWith('#')) {
      const mp = parseTopLevelKeyValue(trimmed, 'model_provider');
      if (mp !== null && isLocalRouterCodexProvider(mp)) {
        if (restoreProvider && !restoredProvider) {
          outTop.push(`model_provider = ${tomlString(restoreProvider)}`);
          restoredProvider = true;
        }
        cleaned.push('model_provider');
        continue;
      }
      const m = parseTopLevelKeyValue(trimmed, 'model');
      if (m !== null && (isLocalRouterCodexModel(m) || Boolean(restore))) {
        if (restoreModel && !restoredModel) {
          outTop.push(`model = ${tomlString(restoreModel)}`);
          restoredModel = true;
          cleaned.push('model');
          continue;
        }
        if (isLocalRouterCodexModel(m) || (restore && !restore.hadModel)) {
          cleaned.push('model');
          continue;
        }
      }
    }

    outTop.push(raw);
  }

  if (inTopLevel) {
    if (restoreProvider && !restoredProvider) {
      outTop.push(`model_provider = ${tomlString(restoreProvider)}`);
      cleaned.push('model_provider');
    }
    if (restoreModel && !restoredModel) {
      outTop.push(`model = ${tomlString(restoreModel)}`);
      cleaned.push('model');
    }
  }

  // Pass 2: `[shell_environment_policy.set]` placeholder OPENAI_API_KEY
  const finalLines: string[] = [];
  for (let i = 0; i < outTop.length; i += 1) {
    const line = outTop[i];
    const secMatch = /^[ \t]*\[([^\]]+)\][ \t]*(?:#.*)?$/.exec(line);
    if (secMatch && secMatch[1].trim() === 'shell_environment_policy.set') {
      let end = i + 1;
      while (end < outTop.length && !/^[ \t]*\[[^\]]+\]/.test(outTop[end])) {
        end += 1;
      }
      const sectionBody = outTop.slice(i + 1, end);
      let removedPlaceholder = false;
      const keptBody: string[] = [];
      for (const bodyLine of sectionBody) {
        const keyVal = parseTopLevelKeyValue(bodyLine.trim(), 'OPENAI_API_KEY');
        if (keyVal !== null && isLocalRouterPlaceholderToken(keyVal)) {
          removedPlaceholder = true;
          continue;
        }
        keptBody.push(bodyLine);
      }

      if (removedPlaceholder) {
        cleaned.push('shell_environment_policy.set.OPENAI_API_KEY');
        const hasRemainingContent = keptBody.some((l) => l.trim().length > 0);
        if (hasRemainingContent) {
          finalLines.push(line, ...keptBody);
        }
        // If the section is now empty, drop the header (and any trailing blank
        // lines it owned) cleanly.
      } else {
        finalLines.push(line, ...sectionBody);
      }
      i = end - 1;
      continue;
    }
    finalLines.push(line);
  }

  // Tidy repeated blank lines created when removing lines/sections.
  const tidied: string[] = [];
  let blankRun = 0;
  for (const line of finalLines) {
    if (line.trim() === '') {
      blankRun += 1;
      if (tidied.length === 0 || blankRun > 1) continue;
      tidied.push('');
    } else {
      blankRun = 0;
      tidied.push(line);
    }
  }
  while (tidied.length > 0 && tidied[tidied.length - 1] === '') tidied.pop();

  return {
    text: tidied.length > 0 ? `${tidied.join('\n')}\n` : '',
    cleaned
  };
}

/**
 * True when `filePath` is a legacy local-router codex wrapper script (e.g.
 * `~/.local/bin/codex` with `CODEX_WRAPPER_GUARD` or `enforces local-router/`)
 * rather than the real `@openai/codex` CLI binary.
 */
export function isLegacyCodexWrapperFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > 8192) return false;
    const text = fs.readFileSync(filePath, 'utf8');
    return text.includes('CODEX_WRAPPER_GUARD') || text.includes('enforces local-router/');
  } catch {
    return false;
  }
}

export function findLegacyCodexWrapper(homeDir?: string): string | null {
  const candidate = path.join(homeDir ? path.resolve(homeDir) : os.homedir(), '.local', 'bin', 'codex');
  return isLegacyCodexWrapperFile(candidate) ? candidate : null;
}

function readText(filePath: string): string {
  try {
    return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
  } catch {
    return '';
  }
}

function writeTextAtomic(filePath: string, text: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, text, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Windows NTFS ignores POSIX mode bits.
  }
}

function parseProfileModel(text: string): string | null {
  const match = /^[ \t]*model[ \t]*=[ \t]*"((?:[^"\\]|\\.)*)"/m.exec(text);
  if (!match) return null;
  return unescapeTomlQuoted(match[1]);
}

function detectUnmanagedLocalOverride(
  configText: string,
  legacyWrapperPath: string | null
): CodexUnmanagedOverride {
  const outside = (() => {
    try {
      return stripManagedBlock(configText);
    } catch {
      return configText;
    }
  })();

  let modelProvider: string | null = null;
  let model: string | null = null;
  let placeholderApiKey = false;
  let currentSection = '';

  for (const rawLine of outside.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const sectionMatch = /^\[([^\]]+)\]/.exec(line);
    if (sectionMatch) {
      currentSection = sectionMatch[1].trim();
      continue;
    }
    if (currentSection === '') {
      const mp = parseTopLevelKeyValue(line, 'model_provider');
      if (mp !== null) modelProvider = mp;
      const m = parseTopLevelKeyValue(line, 'model');
      if (m !== null) model = m;
    } else if (currentSection === 'shell_environment_policy.set') {
      const k = parseTopLevelKeyValue(line, 'OPENAI_API_KEY');
      if (k !== null && isLocalRouterPlaceholderToken(k)) {
        placeholderApiKey = true;
      }
    }
  }

  const warnings: string[] = [];
  if (isLocalRouterCodexProvider(modelProvider)) {
    warnings.push(`~/.codex/config.toml sets top-level model_provider = "${modelProvider}" outside Local Router's managed block — remove or change it to "openai" to use your ChatGPT / OpenAI subscription directly.`);
  }
  if (isLocalRouterCodexModel(model)) {
    warnings.push(`~/.codex/config.toml sets top-level model = "${model}" outside Local Router's managed block — remove or switch to an OpenAI model (e.g. gpt-5.5) when using Codex natively.`);
  }
  if (placeholderApiKey) {
    warnings.push('~/.codex/config.toml [shell_environment_policy.set] sets a local-router placeholder OPENAI_API_KEY.');
  }
  if (legacyWrapperPath) {
    warnings.push(`Legacy Codex wrapper detected at ${legacyWrapperPath} (bypassed by Local Router's shim, but remove it if another app invokes ~/.local/bin/codex directly).`);
  }

  return { modelProvider, model, placeholderApiKey, legacyWrapperPath, warnings };
}

export function readCodexHarnessState(opts?: {
  codexHome?: string;
  homeDir?: string;
}): CodexHarnessState {
  const home = codexHomeDir(opts?.codexHome, opts?.homeDir);
  const configPath = path.join(home, 'config.toml');
  const profilePath = path.join(home, CODEX_PROFILE_FILENAME);

  const configText = readText(configPath);
  let providerBlock: CodexProviderBlockState = 'missing';
  try {
    providerBlock = hasForeignProviderTable(configText)
      ? 'conflict'
      : managedBlockRange(configText)
        ? 'present'
        : 'missing';
  } catch {
    providerBlock = 'conflict';
  }

  const profileText = readText(profilePath);
  const profileModel = parseProfileModel(profileText);
  let profileState: CodexProfileState = 'missing';
  if (profileText.trim()) {
    const pointsAtLocalRouter = new RegExp(
      `^[ \\t]*model_provider[ \\t]*=[ \\t]*"${CODEX_PROVIDER_ID}"`,
      'm'
    ).test(profileText);
    profileState = pointsAtLocalRouter && profileModel ? 'present' : 'stale';
  }

  const top = parseTopLevelCodexKeys(configText);
  // Only inspect ~/.local/bin/codex when inspecting a real/scoped homeDir
  // (skip when a caller passes only an isolated test `codexHome`).
  const legacyWrapperPath = opts?.codexHome && !opts?.homeDir
    ? null
    : findLegacyCodexWrapper(opts?.homeDir);

  return {
    home,
    configPath,
    profilePath,
    providerBlock,
    profile: profileState,
    profileModel,
    topLevelProvider: top.modelProvider,
    topLevelModel: top.model,
    unmanagedOverride: detectUnmanagedLocalOverride(configText, legacyWrapperPath)
  };
}

/**
 * Reconcile Codex config files with the Agents page state.
 *
 * - Enabled (`profile` mode, default): writes `[model_providers.local-router]`
 *   (`requires_openai_auth = false`) + `~/.codex/local-router.config.toml`.
 *   Restores native top-level settings if transitioning down from `global` mode
 *   (or when `cleanLegacyOverrides` is requested).
 * - Enabled (`global` mode): also switches top-level `model_provider` + `model`
 *   in `~/.codex/config.toml` after snapshotting native values so toggling OFF
 *   restores them losslessly.
 * - Disabled: removes the managed block & profile AND cleans Local Router /
 *   Ollama top-level overrides + placeholder `[shell_environment_policy.set]`,
 *   restoring any snapshotted native settings so native Codex OAuth & Orca work
 *   immediately.
 */
export function syncCodexHarnessConfig(opts: {
  enabled: boolean;
  model: string;
  baseUrl: string;
  routingMode?: CodexRoutingMode;
  cleanLegacyOverrides?: boolean;
  codexHome?: string;
  homeDir?: string;
  snapshotPath?: string;
}): CodexSyncResult {
  const routingMode: CodexRoutingMode = opts.routingMode === 'global' ? 'global' : 'profile';
  const home = codexHomeDir(opts?.codexHome, opts?.homeDir);
  const configPath = path.join(home, 'config.toml');
  const profilePath = path.join(home, CODEX_PROFILE_FILENAME);
  const snapshotFilePath = resolveNativeSnapshotPath({
    snapshotPath: opts.snapshotPath,
    homeDir: opts.homeDir,
    isolatedDir: opts.codexHome
  });

  const result: CodexSyncResult = {
    ok: true,
    enabled: Boolean(opts.enabled),
    routingMode,
    configPath,
    profilePath,
    changed: false,
    cleanedOverrides: []
  };

  if (opts.enabled && (!String(opts.model || '').trim() || !String(opts.baseUrl || '').trim())) {
    return { ...result, ok: false, error: 'Codex interception needs a model and a loopback base URL.' };
  }

  try {
    const snapshots = loadNativeSnapshots(snapshotFilePath);

    if (!opts.enabled) {
      const existing = readText(configPath);
      if (existing) {
        // Validate managed block integrity before rewriting.
        managedBlockRange(existing);
        const cleaned = cleanCodexLocalRouterOverrides(existing, {
          restore: snapshots.codex || null,
          removeManaged: true
        });
        if (cleaned.text !== existing) {
          writeTextAtomic(configPath, cleaned.text);
          result.changed = true;
        }
        result.cleanedOverrides = cleaned.cleaned;
      }
      if (snapshots.codex) {
        delete snapshots.codex;
        saveNativeSnapshots(snapshotFilePath, snapshots);
      }

      const profileText = readText(profilePath);
      // Only delete the profile when it still carries our marker — a file the
      // operator replaced by hand is theirs.
      if (profileText.trim() && profileText.startsWith(CODEX_PROFILE_MARKER)) {
        fs.rmSync(profilePath, { force: true });
        result.changed = true;
      }
      return result;
    }

    const model = validateModelId(opts.model);
    const normalizedBase = normalizeLoopbackBase(opts.baseUrl);
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });

    const existing = readText(configPath);
    if (hasForeignProviderTable(existing)) {
      return {
        ...result,
        ok: false,
        error: `${configPath} already defines [model_providers.${CODEX_PROVIDER_ID}]. Rename or remove that table, then retry.`
      };
    }

    let nextConfig = upsertManagedBlock(existing, renderCodexProviderBlock(normalizedBase));

    if (routingMode === 'global') {
      // Snapshot native top-level values once before overriding them.
      if (!snapshots.codex) {
        const currentTop = parseTopLevelCodexKeys(existing);
        const hasNativeProvider = Boolean(currentTop.modelProvider && !isLocalRouterCodexProvider(currentTop.modelProvider));
        const hasNativeModel = Boolean(currentTop.model && !isLocalRouterCodexModel(currentTop.model));
        snapshots.codex = {
          hadModelProvider: hasNativeProvider,
          modelProvider: hasNativeProvider ? currentTop.modelProvider : null,
          hadModel: hasNativeModel,
          model: hasNativeModel ? currentTop.model : null,
          capturedAt: new Date().toISOString()
        };
        saveNativeSnapshots(snapshotFilePath, snapshots);
      }
      // Strip any legacy placeholder OPENAI_API_KEY in [shell_environment_policy.set]
      // because `requires_openai_auth = false` eliminates the need for it.
      const scrubbedPolicy = cleanCodexLocalRouterOverrides(nextConfig, {
        restore: null,
        removeManaged: false
      });
      nextConfig = setCodexTopLevelRouting(scrubbedPolicy.text, {
        modelProvider: CODEX_PROVIDER_ID,
        model
      });
    } else if (snapshots.codex || opts.cleanLegacyOverrides) {
      // Transitioning from `global` -> `profile` or explicit native cleanup:
      // restore native top-level config while keeping the managed block + profile.
      const restored = cleanCodexLocalRouterOverrides(nextConfig, {
        restore: snapshots.codex || null,
        removeManaged: false
      });
      nextConfig = restored.text;
      result.cleanedOverrides = restored.cleaned;
      if (snapshots.codex) {
        delete snapshots.codex;
        saveNativeSnapshots(snapshotFilePath, snapshots);
      }
    }

    if (nextConfig !== existing) {
      writeTextAtomic(configPath, nextConfig);
      result.changed = true;
    }

    const existingProfile = readText(profilePath);
    const nextProfile = renderCodexProfileBlock(model);
    if (existingProfile !== nextProfile) {
      writeTextAtomic(profilePath, nextProfile);
      result.changed = true;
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
