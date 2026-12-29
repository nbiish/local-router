import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

/**
 * System-wide client environment for the agent harnesses the Agents page
 * manages:
 *
 *   Claude Code — Anthropic Messages API (`/v1/messages`)
 *   Codex CLI   — OpenAI Responses API (`/v1/responses`)
 *
 * Each harness family is controlled independently by its shimming toggle:
 * when a harness's interception is enabled, its loopback URL and placeholder
 * key are exported into `~/.config/local-router/env.sh` (and Windows User env).
 * When disabled, ONLY Local Router's own loopback URL / placeholder key values
 * for that family are removed — an operator's real personal API key or custom
 * non-loopback endpoint is never modified or deleted.
 */

export const CLAUDE_ENV_KEYS = [
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_API_URL',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN'
] as const;

export const OPENAI_ENV_KEYS = [
  'OPENAI_BASE_URL',
  'OPENAI_API_BASE',
  'OPENAI_API_KEY'
] as const;

export type AgentEnvSyncResult = {
  ok: boolean;
  envScriptPath: string;
  windows: boolean;
  /** Keys whose env.sh / User value now carries the loopback contract. */
  applied: string[];
  /** Keys cleaned out because their harness shimming is disabled. */
  removed: string[];
  error?: string;
};

export function isLocalRouterLoopbackUrl(value: string | null | undefined): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
    if (!isLoopback) return false;
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return cleanPath === '' || cleanPath === '/v1';
  } catch {
    return false;
  }
}

export function isLocalRouterPlaceholderToken(value: string | null | undefined): boolean {
  if (typeof value !== 'string') return false;
  const lower = value.trim().toLowerCase();
  return lower === 'local-router' || lower === 'local-router-localhost-no-auth';
}

export function isLocalRouterManagedEnvValue(key: string, value: string | null | undefined): boolean {
  if (value == null) return false;
  if (key.endsWith('_BASE_URL') || key.endsWith('_API_URL') || key.endsWith('_API_BASE')) {
    return isLocalRouterLoopbackUrl(value);
  }
  if (key.endsWith('_API_KEY') || key.endsWith('_AUTH_TOKEN')) {
    return isLocalRouterPlaceholderToken(value);
  }
  return false;
}

export function agentHarnessEnv(
  baseUrl?: string,
  opts?: { claudeEnabled?: boolean; codexEnabled?: boolean }
): Record<string, string> {
  const base = (baseUrl || `http://127.0.0.1:${process.env.PORT || '11434'}`).replace(/\/+$/, '');
  const v1 = `${base}/v1`;
  const includeClaude = opts?.claudeEnabled !== false;
  const includeCodex = opts?.codexEnabled !== false;
  const out: Record<string, string> = {};
  if (includeClaude) {
    out.ANTHROPIC_BASE_URL = base;
    out.ANTHROPIC_API_URL = base;
    out.ANTHROPIC_API_KEY = 'local-router';
    out.ANTHROPIC_AUTH_TOKEN = 'local-router';
  }
  if (includeCodex) {
    out.OPENAI_BASE_URL = v1;
    out.OPENAI_API_BASE = v1;
    out.OPENAI_API_KEY = 'local-router';
  }
  return out;
}

function shellExportLine(key: string, value: string): string {
  return `export ${key}="${String(value).replace(/(["\\$`])/g, '\\$1')}"`;
}

function parseShellExportValue(line: string, key: string): string | null {
  const match = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=\\s*(.*)$`).exec(line);
  if (!match) return null;
  let raw = match[1].trim();
  if (
    (raw.startsWith('"') && raw.endsWith('"')) ||
    (raw.startsWith("'") && raw.endsWith("'"))
  ) {
    raw = raw.slice(1, -1);
  }
  return raw.replace(/\\(["\\$`])/g, '$1');
}

/**
 * Remove Local Router's own managed exports for disabled harness families while
 * preserving any operator-authored values (e.g. a real personal OPENAI_API_KEY
 * or non-loopback endpoint).
 */
export function removeManagedShellExports(existing: string, keysToRemove: readonly string[]): string {
  if (!existing || keysToRemove.length === 0) return existing;
  const keySet = new Set(keysToRemove);
  const lines = existing.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];

  for (const line of lines) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    const key = match?.[1];
    if (key && keySet.has(key)) {
      const value = parseShellExportValue(line, key);
      if (isLocalRouterManagedEnvValue(key, value)) {
        continue;
      }
    }
    out.push(line);
  }

  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  return out.length > 0 ? `${out.join('\n')}\n` : '';
}

/**
 * Update-or-append managed exports while preserving every unrelated line and
 * the operator's ordering. A previous bug used `existingEnv.includes(key)`, so
 * a changed base URL or key was silently left stale.
 */
export function upsertShellExports(existing: string, vars: Record<string, string>): string {
  const lines = existing.length > 0 ? existing.replace(/\r\n/g, '\n').split('\n') : [];
  const out: string[] = [];
  const written = new Set<string>();

  for (const line of lines) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    const key = match?.[1];
    if (key && Object.prototype.hasOwnProperty.call(vars, key)) {
      // Rewrite the first occurrence in place and drop any duplicates so a
      // stale later export cannot win when the file is sourced.
      if (written.has(key)) continue;
      out.push(shellExportLine(key, vars[key]));
      written.add(key);
      continue;
    }
    out.push(line);
  }

  if (written.size < Object.keys(vars).length) {
    for (const [key, value] of Object.entries(vars)) {
      if (written.has(key)) continue;
      out.push(shellExportLine(key, value));
      written.add(key);
    }
  }

  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  return out.length > 0 ? `${out.join('\n')}\n` : '';
}

export function readShellExport(content: string, key: string): string | null {
  for (const line of content.replace(/\r\n/g, '\n').split('\n')) {
    const value = parseShellExportValue(line, key);
    if (value !== null) return value;
  }
  return null;
}

function psQuote(value: string): string {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function writeWindowsUserEnv(vars: Record<string, string>, removeKeys: readonly string[] = []): void {
  const setPairs = Object.entries(vars)
    .map(([key, value]) => `@{ k = ${psQuote(key)}; v = ${psQuote(value)} }`)
    .join(', ');
  const removeList = removeKeys.map((k) => psQuote(k)).join(', ');
  const scriptParts = ["$ErrorActionPreference = 'Stop'"];
  if (setPairs) {
    scriptParts.push(`foreach ($p in @(${setPairs})) { [Environment]::SetEnvironmentVariable($p.k, $p.v, 'User') }`);
  }
  if (removeList) {
    // Only clear User env vars that still hold Local Router's loopback URL or
    // placeholder key so a user's personal API key is never touched.
    scriptParts.push(
      `foreach ($k in @(${removeList})) {` +
      ` $cur = [Environment]::GetEnvironmentVariable($k, 'User');` +
      ` if ($null -ne $cur) {` +
      `  $t = $cur.Trim();` +
      `  $isManaged = ($t -eq 'local-router') -or ($t -eq 'local-router-localhost-no-auth') -or ($t -match '^https?://(127\\.0\\.0\\.1|localhost|\\[::1\\])(:\\d+)?(/v1)?/?$');` +
      `  if ($isManaged) { [Environment]::SetEnvironmentVariable($k, $null, 'User') }` +
      ` }` +
      `}`
    );
  }
  if (scriptParts.length === 1) return;
  execFileSync(
    'powershell',
    ['-NoProfile', '-Command', scriptParts.join('; ')],
    { stdio: 'ignore' }
  );
}

function syncIntoWsl(envScript: string): void {
  try {
    const wslCheck = execFileSync('wsl', ['-e', 'sh', '-c', 'echo wsl_ok'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    if (wslCheck !== 'wsl_ok') return;
    const b64Env = Buffer.from(envScript).toString('base64');
    execFileSync('wsl', ['-e', 'sh', '-c', `
      mkdir -p ~/.config/local-router
      echo "${b64Env}" | base64 -d > ~/.config/local-router/env.sh
    `], { stdio: 'ignore' });
  } catch {
    // WSL is optional; the Windows files remain the source of truth.
  }
}

function ensureRcSource(homeDir: string): void {
  for (const rcName of ['.bashrc', '.zshrc', '.profile']) {
    const rcPath = path.join(homeDir, rcName);
    if (!fs.existsSync(rcPath)) continue;
    const existing = fs.readFileSync(rcPath, 'utf8');
    if (existing.includes('local-router/env.sh')) continue;
    fs.appendFileSync(
      rcPath,
      '\n# Local Router environment variables\n[ -f "$HOME/.config/local-router/env.sh" ] && source "$HOME/.config/local-router/env.sh"\n'
    );
  }
}

export function syncSystemAgentEnv(opts?: {
  homeDir?: string;
  baseUrl?: string;
  skipOsEnvironment?: boolean;
  claudeEnabled?: boolean;
  codexEnabled?: boolean;
}): AgentEnvSyncResult {
  const isWin = process.platform === 'win32';
  const homeDir = opts?.homeDir || os.homedir();
  const configDir = path.join(homeDir, '.config', 'local-router');
  const envScriptPath = path.join(configDir, 'env.sh');
  const claudeEnabled = opts?.claudeEnabled !== false;
  const codexEnabled = opts?.codexEnabled !== false;
  const vars = agentHarnessEnv(opts?.baseUrl, { claudeEnabled, codexEnabled });
  const removeKeys: string[] = [
    ...(claudeEnabled ? [] : [...CLAUDE_ENV_KEYS]),
    ...(codexEnabled ? [] : [...OPENAI_ENV_KEYS])
  ];
  const skipOsEnvironment = opts?.skipOsEnvironment === true || process.env.LOCAL_ROUTER_SKIP_OS_ENV === '1';

  try {
    fs.mkdirSync(configDir, { recursive: true });
    const existing = fs.existsSync(envScriptPath) ? fs.readFileSync(envScriptPath, 'utf8') : '';
    const cleaned = removeManagedShellExports(existing, removeKeys);
    const next = Object.keys(vars).length > 0 ? upsertShellExports(cleaned, vars) : cleaned;
    if (next !== existing) {
      fs.writeFileSync(envScriptPath, next, { encoding: 'utf8', mode: 0o600 });
    } else if (fs.existsSync(envScriptPath)) {
      fs.chmodSync(envScriptPath, 0o600);
    }

    if (isWin) {
      if (!skipOsEnvironment) {
        try {
          writeWindowsUserEnv(vars, removeKeys);
        } catch {
          // Non-fatal: env.sh (sourced by the shims) still applies for CLI runs.
        }
        syncIntoWsl(next);
      }
    } else {
      ensureRcSource(homeDir);
    }

    return {
      ok: true,
      envScriptPath,
      windows: isWin,
      applied: Object.keys(vars),
      removed: removeKeys
    };
  } catch (err: any) {
    return {
      ok: false,
      envScriptPath,
      windows: isWin,
      applied: [],
      removed: [],
      error: err?.message || String(err)
    };
  }
}
