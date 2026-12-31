import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  isLocalRouterLoopbackUrl,
  isLocalRouterPlaceholderToken
} from './agent-env-sync';
import type { ClaudeRoutingMode } from './config-persistence';

/**
 * Specialized Claude Code settings manager (`~/.claude/settings.json`).
 *
 * Claude Code supports two routing scopes when Local Router shimming is ON:
 *   - `shim` (default): `env.sh` + `bin/claude` shim + `/v1/messages` slot
 *     remapping. Leaves `~/.claude/settings.json` clean so GUI/IDE launches can
 *     use a native Claude subscription independently if desired.
 *   - `settings`: ALSO syncs Local Router loopback `env` entries inside
 *     `~/.claude/settings.json` so IDE extensions, Orca, and desktop launches
 *     that bypass shell `env.sh` and PATH shims also route through Local Router.
 *
 * When Claude shimming is turned OFF (or switched back to `shim`), ONLY Local
 * Router's own loopback URL / placeholder key entries are removed from
 * `settings.json` `"env"` — hooks, permissions, model, custom env vars, and
 * any operator-owned real `ANTHROPIC_API_KEY` are never modified or deleted.
 */

export type ClaudeSettingsState = 'present' | 'missing' | 'stale' | 'invalid';

export type ClaudeUnmanagedOverride = {
  baseUrl: string | null;
  apiUrl: string | null;
  placeholderApiKey: boolean;
  placeholderAuthToken: boolean;
  autoModeServerDisabled: boolean;
  warnings: string[];
};

export type ClaudeHarnessConfigState = {
  dir: string;
  settingsPath: string;
  exists: boolean;
  settingsState: ClaudeSettingsState;
  observedEnv: Record<string, string | null>;
  unmanagedOverride: ClaudeUnmanagedOverride;
};

export type ClaudeSyncResult = {
  ok: boolean;
  enabled: boolean;
  routingMode: ClaudeRoutingMode;
  settingsPath: string;
  changed: boolean;
  cleanedKeys: string[];
  error?: string;
};

export function claudeConfigDir(override?: string, homeDir?: string): string {
  const explicit = (override || process.env.CLAUDE_CONFIG_DIR || '').trim();
  if (explicit) return path.resolve(explicit);
  return path.join(homeDir ? path.resolve(homeDir) : os.homedir(), '.claude');
}

export function claudeSettingsPath(override?: string, homeDir?: string): string {
  return path.join(claudeConfigDir(override, homeDir), 'settings.json');
}

function normalizeLoopbackBase(baseUrl: string): string {
  const trimmed = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed || !isLocalRouterLoopbackUrl(trimmed)) {
    throw new Error(`Claude local-router baseUrl must be a loopback URL, got: ${trimmed || '(empty)'}`);
  }
  return trimmed.replace(/\/v1$/i, '');
}

function writeJsonAtomic(filePath: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Windows NTFS ignores POSIX mode bits.
  }
}

export function readClaudeHarnessState(opts?: {
  claudeConfigDir?: string;
  homeDir?: string;
  baseUrl?: string;
}): ClaudeHarnessConfigState {
  const dir = claudeConfigDir(opts?.claudeConfigDir, opts?.homeDir);
  const settingsPath = path.join(dir, 'settings.json');
  const expectedBase = opts?.baseUrl
    ? String(opts.baseUrl).trim().replace(/\/+$/, '').replace(/\/v1$/i, '')
    : null;

  const emptyOverride: ClaudeUnmanagedOverride = {
    baseUrl: null,
    apiUrl: null,
    placeholderApiKey: false,
    placeholderAuthToken: false,
    autoModeServerDisabled: false,
    warnings: []
  };

  if (!fs.existsSync(settingsPath)) {
    return {
      dir,
      settingsPath,
      exists: false,
      settingsState: 'missing',
      observedEnv: {
        ANTHROPIC_BASE_URL: null,
        ANTHROPIC_API_URL: null,
        ANTHROPIC_API_KEY: null,
        ANTHROPIC_AUTH_TOKEN: null,
        CLAUDE_CODE_AUTO_MODE_SERVER: null
      },
      unmanagedOverride: emptyOverride
    };
  }

  try {
    const raw = fs.readFileSync(settingsPath, 'utf8');
    const parsed = raw.trim() ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        dir,
        settingsPath,
        exists: true,
        settingsState: 'invalid',
        observedEnv: {
          ANTHROPIC_BASE_URL: null,
          ANTHROPIC_API_URL: null,
          ANTHROPIC_API_KEY: null,
          ANTHROPIC_AUTH_TOKEN: null,
          CLAUDE_CODE_AUTO_MODE_SERVER: null
        },
        unmanagedOverride: emptyOverride
      };
    }

    const envObj = parsed.env && typeof parsed.env === 'object' && !Array.isArray(parsed.env)
      ? (parsed.env as Record<string, unknown>)
      : {};
    const strOrNull = (k: string): string | null =>
      typeof envObj[k] === 'string' && String(envObj[k]).trim() ? String(envObj[k]).trim() : null;

    const baseUrlVal = strOrNull('ANTHROPIC_BASE_URL');
    const apiUrlVal = strOrNull('ANTHROPIC_API_URL');
    const apiKeyVal = strOrNull('ANTHROPIC_API_KEY');
    const authTokenVal = strOrNull('ANTHROPIC_AUTH_TOKEN');
    const autoModeVal = strOrNull('CLAUDE_CODE_AUTO_MODE_SERVER');

    const baseIsLoopback = isLocalRouterLoopbackUrl(baseUrlVal);
    const apiIsLoopback = isLocalRouterLoopbackUrl(apiUrlVal);
    const placeholderApiKey = isLocalRouterPlaceholderToken(apiKeyVal);
    const placeholderAuthToken = isLocalRouterPlaceholderToken(authTokenVal);
    const autoModeServerDisabled = autoModeVal === '0';

    const warnings: string[] = [];
    if (baseIsLoopback) {
      warnings.push(`~/.claude/settings.json env sets ANTHROPIC_BASE_URL = "${baseUrlVal}" — remove it to use your native Claude subscription directly.`);
    }
    if (apiIsLoopback) {
      warnings.push(`~/.claude/settings.json env sets ANTHROPIC_API_URL = "${apiUrlVal}".`);
    }
    if (placeholderApiKey || placeholderAuthToken) {
      warnings.push('~/.claude/settings.json env sets a local-router placeholder Anthropic key/token.');
    }

    let settingsState: ClaudeSettingsState = 'missing';
    if (baseIsLoopback || apiIsLoopback || placeholderApiKey || placeholderAuthToken) {
      const baseMatches = Boolean(
        baseUrlVal &&
        isLocalRouterLoopbackUrl(baseUrlVal) &&
        (!expectedBase || baseUrlVal.replace(/\/+$/, '') === expectedBase)
      );
      settingsState = baseMatches && (placeholderAuthToken || placeholderApiKey) ? 'present' : 'stale';
    }

    return {
      dir,
      settingsPath,
      exists: true,
      settingsState,
      observedEnv: {
        ANTHROPIC_BASE_URL: baseUrlVal,
        ANTHROPIC_API_URL: apiUrlVal,
        ANTHROPIC_API_KEY: placeholderApiKey ? apiKeyVal : (apiKeyVal ? '<configured>' : null),
        ANTHROPIC_AUTH_TOKEN: placeholderAuthToken ? authTokenVal : (authTokenVal ? '<configured>' : null),
        CLAUDE_CODE_AUTO_MODE_SERVER: autoModeVal
      },
      unmanagedOverride: {
        baseUrl: baseIsLoopback ? baseUrlVal : null,
        apiUrl: apiIsLoopback ? apiUrlVal : null,
        placeholderApiKey,
        placeholderAuthToken,
        autoModeServerDisabled,
        warnings
      }
    };
  } catch {
    return {
      dir,
      settingsPath,
      exists: true,
      settingsState: 'invalid',
      observedEnv: {
        ANTHROPIC_BASE_URL: null,
        ANTHROPIC_API_URL: null,
        ANTHROPIC_API_KEY: null,
        ANTHROPIC_AUTH_TOKEN: null,
        CLAUDE_CODE_AUTO_MODE_SERVER: null
      },
      unmanagedOverride: emptyOverride
    };
  }
}

/**
 * Reconcile `~/.claude/settings.json` with Claude Code's toggle & routing mode.
 *
 * - `enabled && routingMode === 'settings'`: writes managed loopback env keys
 *   into `settings.json` `"env"` without overwriting real personal keys or
 *   unrelated settings (hooks, permissions, model).
 * - `!enabled` or `routingMode === 'shim'`: removes ONLY Local Router loopback
 *   URL / placeholder token keys from `settings.json` `"env"` (never creating
 *   the file if absent, never touching real keys).
 */
export function syncClaudeHarnessConfig(opts: {
  enabled: boolean;
  routingMode?: ClaudeRoutingMode;
  baseUrl: string;
  claudeConfigDir?: string;
  homeDir?: string;
}): ClaudeSyncResult {
  const routingMode: ClaudeRoutingMode = opts.routingMode === 'settings' ? 'settings' : 'shim';
  const settingsPath = claudeSettingsPath(opts.claudeConfigDir, opts.homeDir);
  const result: ClaudeSyncResult = {
    ok: true,
    enabled: Boolean(opts.enabled),
    routingMode,
    settingsPath,
    changed: false,
    cleanedKeys: []
  };

  try {
    const shouldWriteSettings = Boolean(opts.enabled) && routingMode === 'settings';

    if (!shouldWriteSettings) {
      if (!fs.existsSync(settingsPath)) return result;
      const raw = fs.readFileSync(settingsPath, 'utf8');
      if (!raw.trim()) return result;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ...result, ok: false, error: `${settingsPath} is not a JSON object.` };
      }
      const doc = parsed as Record<string, any>;
      if (!doc.env || typeof doc.env !== 'object' || Array.isArray(doc.env)) {
        return result;
      }

      const envObj = doc.env as Record<string, unknown>;
      const hadLocalRouterRouting =
        isLocalRouterLoopbackUrl(typeof envObj.ANTHROPIC_BASE_URL === 'string' ? envObj.ANTHROPIC_BASE_URL : null) ||
        isLocalRouterLoopbackUrl(typeof envObj.ANTHROPIC_API_URL === 'string' ? envObj.ANTHROPIC_API_URL : null) ||
        isLocalRouterPlaceholderToken(typeof envObj.ANTHROPIC_API_KEY === 'string' ? envObj.ANTHROPIC_API_KEY : null) ||
        isLocalRouterPlaceholderToken(typeof envObj.ANTHROPIC_AUTH_TOKEN === 'string' ? envObj.ANTHROPIC_AUTH_TOKEN : null);

      const cleaned: string[] = [];
      for (const urlKey of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_API_URL'] as const) {
        if (typeof envObj[urlKey] === 'string' && isLocalRouterLoopbackUrl(envObj[urlKey] as string)) {
          delete envObj[urlKey];
          cleaned.push(urlKey);
        }
      }
      for (const keyName of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'] as const) {
        if (typeof envObj[keyName] === 'string' && isLocalRouterPlaceholderToken(envObj[keyName] as string)) {
          delete envObj[keyName];
          cleaned.push(keyName);
        }
      }
      if (hadLocalRouterRouting && envObj.CLAUDE_CODE_AUTO_MODE_SERVER === '0') {
        delete envObj.CLAUDE_CODE_AUTO_MODE_SERVER;
        cleaned.push('CLAUDE_CODE_AUTO_MODE_SERVER');
      }

      if (cleaned.length > 0) {
        writeJsonAtomic(settingsPath, doc);
        result.changed = true;
        result.cleanedKeys = cleaned;
      }
      return result;
    }

    const base = normalizeLoopbackBase(opts.baseUrl);
    let doc: Record<string, any> = {};
    if (fs.existsSync(settingsPath)) {
      const raw = fs.readFileSync(settingsPath, 'utf8');
      if (raw.trim()) {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return { ...result, ok: false, error: `${settingsPath} is not a JSON object.` };
        }
        doc = parsed as Record<string, any>;
      }
    }

    if (!doc.env || typeof doc.env !== 'object' || Array.isArray(doc.env)) {
      doc.env = {};
    }
    const envObj = doc.env as Record<string, unknown>;
    const before = JSON.stringify(doc);

    envObj.ANTHROPIC_BASE_URL = base;
    envObj.ANTHROPIC_API_URL = base;
    if (!envObj.ANTHROPIC_AUTH_TOKEN || isLocalRouterPlaceholderToken(String(envObj.ANTHROPIC_AUTH_TOKEN))) {
      envObj.ANTHROPIC_AUTH_TOKEN = 'local-router';
    }
    if (!envObj.ANTHROPIC_API_KEY || isLocalRouterPlaceholderToken(String(envObj.ANTHROPIC_API_KEY))) {
      envObj.ANTHROPIC_API_KEY = 'local-router';
    }
    if (!envObj.CLAUDE_CODE_AUTO_MODE_SERVER) {
      envObj.CLAUDE_CODE_AUTO_MODE_SERVER = '0';
    }

    if (JSON.stringify(doc) !== before) {
      writeJsonAtomic(settingsPath, doc);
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
