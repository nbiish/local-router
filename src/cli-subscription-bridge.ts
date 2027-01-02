import { spawn, execFile as execFileCallback } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import {
  isPathOnMacRemovableVolumeNoTraverse,
  stripMacRemovablePathEntries
} from './pqc-bin-path';

const execFileAsync = promisify(execFileCallback);

const DEFAULT_BRIDGE_TIMEOUT_MS = 180_000;
const STATUS_PROBE_TIMEOUT_MS = 8_000;
const MODELS_PROBE_TIMEOUT_MS = 12_000;
const USAGE_PROBE_TIMEOUT_MS = 10_000;

const BINARY_CACHE_TTL_MS = 15 * 60_000;
const STATUS_CACHE_TTL_MS = 30 * 60_000;
const MODELS_CACHE_TTL_MS = 60 * 60_000;
const USAGE_CACHE_TTL_MS = 15 * 60_000;

const TOOL_CALL_START_SENTINEL = '<<<LR_TOOL_CALLS_JSON>>>';
const TOOL_CALL_END_SENTINEL = '<<<END_LR_TOOL_CALLS_JSON>>>';

const VALID_COPILOT_AUTO_TIERS = new Set(['balance', 'intelligence']);
const VALID_EFFORT_LEVELS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const SAFE_MODEL_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{0,127}$/;

export const COPILOT_BALANCED_AUTO_NOTE =
  'Copilot subscription tier allows auto mode on balanced (--auto-tier balance) only; endpoint models remain listed below for review.';

export type CopilotAutoTier = 'balance' | 'intelligence';

export function defaultCopilotAutoTier(): CopilotAutoTier {
  const raw = String(process.env.LOCAL_ROUTER_COPILOT_AUTO_TIER || '').trim().toLowerCase();
  if (raw === 'intelligence') return 'intelligence';
  return 'balance';
}

export type CliSubscriptionProvider = 'github-copilot' | 'antigravity' | 'cursor';

export type CliBridgeErrorType =
  | 'upstream_http_rate_limit'
  | 'upstream_http_quota'
  | 'upstream_http_auth'
  | 'upstream_model_not_found'
  | 'upstream_http_unavailable'
  | 'upstream_http';

export interface OpenAiToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface CliBridgeUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  prompt_tokens_details?: { cached_tokens?: number };
  completion_tokens_details?: { reasoning_tokens?: number };
}

export interface CliBridgeAttemptSuccess {
  ok: true;
  value: {
    providerName: CliSubscriptionProvider;
    actualModel: string;
    servedModelId: string;
    requestBody: any;
    response: globalThis.Response;
    resolvedUpstreamModel?: string;
    elapsedMs: number;
  };
}

export interface CliBridgeAttemptFailure {
  ok: false;
  error: {
    errorType: CliBridgeErrorType;
    status: number;
    providerName: CliSubscriptionProvider;
    actualModel: string;
    message: string;
    responseHeaders?: Record<string, string | undefined>;
    responseText?: string;
  };
}

export type CliBridgeAttemptResult = CliBridgeAttemptSuccess | CliBridgeAttemptFailure;

export interface AntigravityQuotaBucket {
  id: string;
  name: string;
  window: '5h' | 'weekly' | string;
  remainingFraction: number;
  resetTime?: string;
  description?: string;
}

export interface AntigravityQuotaGroup {
  name: string;
  groupKey: 'gemini' | '3p' | 'other';
  description?: string;
  buckets: AntigravityQuotaBucket[];
  exhausted: boolean;
  blockingResetTime?: string;
  blockingWindow?: string;
}

export interface AntigravityUsageSnapshot {
  fetchedAt: number;
  description?: string;
  groups: AntigravityQuotaGroup[];
}

export interface AntigravityDiscoveredModel {
  id: string;
  object: 'model';
  owned_by: 'antigravity';
  displayName?: string;
  contextLength: number;
  outputTokens: number;
  supportsTools: boolean;
  supportsImages: boolean;
  supportsCache: boolean;
  supportsReasoning: boolean;
  tier: 'subscription';
}

export interface CopilotCliStatus {
  installed: boolean;
  binaryPath: string | null;
  authenticated: boolean;
  accountLabel?: string;
  source?: 'config' | 'env' | 'oauth' | 'none';
}

export interface AntigravityCliStatus {
  installed: boolean;
  binaryPath: string | null;
  authenticated: boolean;
  accountLabel?: string;
  checkedAt: number;
  error?: string;
}

export interface CursorCliStatus {
  installed: boolean;
  binaryPath: string | null;
  authenticated: boolean;
}

export interface OpenAiSubscriptionStatus {
  installed: boolean;
  authenticated: boolean;
  authMode: 'oauth' | 'api-key' | 'none';
  accountLabel?: string;
  transport: 'codex-oauth' | 'api-key' | 'unconfigured';
  endpoint: string;
  tierRestrictionNote: string;
}

export interface SubscriptionUsageSummary {
  checkedAt: string;
  providers: {
    antigravity: AntigravityCliStatus & {
      transport: 'cli-bridge';
      discoveredModelCount: number;
      quota: AntigravityUsageSnapshot | null;
      tierRestrictionNote: string;
    };
    cursor: CursorCliStatus & {
      transport: 'cli-bridge';
      supportsAutoModel: boolean;
      tierRestrictionNote: string;
    };
    'github-copilot': CopilotCliStatus & {
      transport: 'cli-bridge';
      supportsAutoModel: boolean;
      defaultAutoTier: CopilotAutoTier;
      autoTiers: CopilotAutoTier[];
      tierRestrictionNote: string;
    };
    openai: OpenAiSubscriptionStatus;
  };
}

// ---------------------------------------------------------------------------
// Module caches (in-memory, TTL-bounded, resettable for tests)
// ---------------------------------------------------------------------------

const binaryCache = new Map<'copilot' | 'agy' | 'cursor', { path: string | null; checkedAt: number }>();
let agyStatusCache: AntigravityCliStatus | null = null;
let agyStatusInFlight: Promise<AntigravityCliStatus> | null = null;
let agyModelsCache: { models: AntigravityDiscoveredModel[]; fetchedAt: number } | null = null;
let agyModelsInFlight: Promise<AntigravityDiscoveredModel[]> | null = null;
let agyUsageCache: AntigravityUsageSnapshot | null = null;
let agyUsageInFlight: Promise<AntigravityUsageSnapshot | null> | null = null;

export function resetCliBridgeCaches(): void {
  binaryCache.clear();
  agyStatusCache = null;
  agyStatusInFlight = null;
  agyModelsCache = null;
  agyModelsInFlight = null;
  agyUsageCache = null;
  agyUsageInFlight = null;
}

// ---------------------------------------------------------------------------
// Sanitization & validation helpers
// ---------------------------------------------------------------------------

function sanitizeText(text: unknown, maxLen = 400): string {
  // Strip ANSI escape codes and control/bidi override characters.
  return String(text ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/** Validate a model slug before passing it to a CLI argv array (CWE-88 defense). */
export function sanitizeCliModelSlug(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('-')) return null;
  if (!SAFE_MODEL_SLUG_RE.test(trimmed)) return null;
  return trimmed;
}

export function parseCopilotModelSpec(actualModel: string): {
  model: string;
  autoTier?: CopilotAutoTier;
} | null {
  const trimmed = String(actualModel || '').trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'auto') {
    return { model: 'auto', autoTier: defaultCopilotAutoTier() };
  }
  // Retired Copilot CLI profile (copilot 1.0.129 rejects `--auto-tier efficiency`).
  if (/^auto[:/-]efficiency$/.test(lower)) {
    return null;
  }
  const autoTierMatch = /^auto[:/-](balance|balanced|intelligence)$/.exec(lower);
  if (autoTierMatch) {
    const normalized: CopilotAutoTier = autoTierMatch[1] === 'intelligence' ? 'intelligence' : 'balance';
    if (VALID_COPILOT_AUTO_TIERS.has(normalized)) {
      return { model: 'auto', autoTier: normalized };
    }
  }
  const safe = sanitizeCliModelSlug(trimmed);
  if (!safe) return null;
  return { model: safe };
}

export function extractReasoningEffort(body: any): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const raw = body.reasoning_effort ?? body.extra_body?.reasoning_effort;
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase();
    if (VALID_EFFORT_LEVELS.has(normalized)) return normalized;
  }
  if (body.think === false || body.enable_thinking === false) return 'none';
  return undefined;
}

function bridgeTimeoutMs(): number {
  const raw = Number(process.env.LOCAL_ROUTER_CLI_BRIDGE_TIMEOUT_MS);
  return Number.isFinite(raw) && raw >= 5_000 && raw <= 900_000
    ? Math.round(raw)
    : DEFAULT_BRIDGE_TIMEOUT_MS;
}

function isLocalLoopbackUrl(value: string | undefined): boolean {
  if (!value) return false;
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(value.trim());
}

function isPlaceholderRouterKey(value: string | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim().toLowerCase();
  return trimmed === 'local-router' || trimmed === 'local-router-localhost-no-auth';
}

/**
 * Build an isolated subprocess environment that preserves user auth/keychain
 * access for the first-party CLI while stripping Local Router loopback shims
 * so a CLI bridge can never loop back into Local Router.
 */
export function buildIsolatedCliEnv(
  kind: 'copilot' | 'agy' | 'cursor',
  opts?: { platform?: NodeJS.Platform; baseEnv?: NodeJS.ProcessEnv; lstat?: (p: string) => { isSymbolicLink: () => boolean }; readlink?: (p: string) => string }
): NodeJS.ProcessEnv {
  const platform = opts?.platform ?? process.platform;
  const env: NodeJS.ProcessEnv = { ...(opts?.baseEnv ?? process.env), NO_COLOR: '1' };

  // On macOS, strip `/Volumes/...` and symlink-to-`/Volumes/...` directories
  // from child PATH so spawned shells (`/bin/sh`, `/usr/bin/env`) and first-
  // party CLIs never trigger macOS Removable Volumes TCC prompts while walking
  // PATH entries.
  if (platform === 'darwin' && typeof env.PATH === 'string') {
    const cleaned = stripMacRemovablePathEntries(env.PATH, {
      platform,
      lstat: opts?.lstat,
      readlink: opts?.readlink
    });
    if (cleaned) env.PATH = cleaned;
  }

  // Never allow Local Router's own shimmed loopback endpoints/placeholder keys
  // to hijack or loop back into a first-party CLI subprocess.
  for (const urlVar of ['OPENAI_BASE_URL', 'OPENAI_API_BASE', 'ANTHROPIC_BASE_URL', 'OLLAMA_HOST']) {
    if (isLocalLoopbackUrl(env[urlVar])) delete env[urlVar];
  }
  for (const keyVar of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']) {
    if (isPlaceholderRouterKey(env[keyVar])) delete env[keyVar];
  }

  if (kind === 'copilot') {
    // Hard runtime containment: block all child process / shell / MCP spawns.
    env.COPILOT_ALLOW_PROCESS_SPAWN = '0';
    env.COPILOT_AUTO_UPDATE = 'false';
    env.COPILOT_ALLOW_ALL = 'false';
  }

  return env;
}

// ---------------------------------------------------------------------------
// Cross-platform binary resolution
// ---------------------------------------------------------------------------

/**
 * Resolve a cross-platform `spawn` / `execFile` invocation with `shell: false`.
 * - `.mjs` / `.cjs` / `.js` scripts invoke `process.execPath` directly so Node
 *   test mocks and JS CLI entrypoints work identically on Windows and POSIX.
 * - Windows `.cmd` / `.bat` shims (e.g. npm-installed CLIs) cannot be launched
 *   with `shell: false` directly on Node 22/24 (CVE-2024-27980 -> EINVAL/EFTYPE);
 *   route them through `cmd.exe /d /c` ONLY after asserting every argument is
 *   free of cmd metacharacters (prompts travel over `stdin`, never argv).
 */
export function resolveSpawnInvocation(
  binary: string,
  args: string[],
  platform: NodeJS.Platform = process.platform
): { command: string; args: string[] } {
  if (/\.(mjs|cjs|js)$/i.test(binary)) {
    return { command: process.execPath, args: [binary, ...args] };
  }
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(binary)) {
    const unsafeCmdMeta = /[\r\n&|<>^%!"']/;
    for (const arg of args) {
      if (unsafeCmdMeta.test(arg)) {
        throw new Error('Refused to pass shell metacharacter to Windows .cmd shim.');
      }
    }
    return {
      command: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/c', binary, ...args]
    };
  }
  return { command: binary, args };
}

async function execCliFile(
  binary: string,
  args: string[],
  options: { timeout: number; maxBuffer: number; cwd?: string; env: NodeJS.ProcessEnv }
): Promise<{ stdout: string; stderr: string }> {
  const inv = resolveSpawnInvocation(binary, args);
  return execFileAsync(inv.command, inv.args, {
    ...options,
    shell: false,
    windowsHide: true
  });
}

function executableExists(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (process.platform === 'win32') return true;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * True on macOS when a candidate binary (or its symlink target) resides on a
 * mounted external/removable volume under `/Volumes/...`. Launching such a
 * binary from a desktop `.app` triggers macOS TCC Removable Volumes prompts, so
 * local-disk copies (e.g. `~/.local/bin/agy`) must always win when present.
 */
export function isMacRemovableVolumePath(
  filePath: string,
  opts?: {
    platform?: NodeJS.Platform;
    realpath?: (p: string) => string;
    readlink?: (p: string) => string;
    lstat?: (p: string) => { isSymbolicLink: () => boolean };
  }
): boolean {
  const platform = opts?.platform ?? process.platform;
  if (platform !== 'darwin') return false;
  if (/^\/Volumes(?:\/|$)/i.test(path.resolve(filePath))) return true;
  // First check lexical path and ancestor symlinks via lstat+readlink ONLY so
  // symlinked removable dirs (e.g. ~/.gemini -> /Volumes/...) are detected
  // without ever calling realpath/stat on /Volumes/... (avoids TCC prompts).
  if (!opts?.realpath && isPathOnMacRemovableVolumeNoTraverse(filePath, {
    platform,
    lstat: opts?.lstat,
    readlink: opts?.readlink
  })) {
    return true;
  }
  try {
    const resolved = (opts?.realpath ?? fs.realpathSync)(filePath);
    return /^\/Volumes(?:\/|$)/i.test(resolved);
  } catch {
    // Fail closed when realpath fails (e.g. EPERM/EACCES on a TCC-gated
    // /Volumes symlink or broken link): treat as removable/unverified so a
    // verified local-disk binary always wins over an unreadable symlink.
    try {
      const target = (opts?.readlink ?? fs.readlinkSync)(filePath);
      if (/^\/Volumes(?:\/|$)/i.test(target)) return true;
    } catch {
      // Fall through to fail-closed default.
    }
    return true;
  }
}

/**
 * Pick the best executable from an ordered list of existing candidate paths.
 * Preserves order, except on macOS where any local-volume binary is preferred
 * ahead of a binary whose realpath lands on `/Volumes/...`.
 */
export function selectPreferredCliBinary(
  candidates: readonly string[],
  opts?: { platform?: NodeJS.Platform; realpath?: (p: string) => string }
): string | null {
  let removableFallback: string | null = null;
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (isMacRemovableVolumePath(candidate, opts)) {
      if (!removableFallback) removableFallback = candidate;
      continue;
    }
    return candidate;
  }
  return removableFallback;
}

function candidateBinaryDirs(): string[] {
  const pathEnv = process.env.PATH || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const home = os.homedir();
  const extraDirs = process.platform === 'win32'
    ? [
        path.join(home, '.local', 'bin'),
        path.join(home, '.gemini', 'bin'),
        path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Programs', 'antigravity'),
        path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm')
      ]
    : [
        path.join(home, '.local', 'bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
        '/usr/bin',
        path.join(home, '.gemini', 'bin')
      ];
  const merged = [...new Set([...dirs, ...extraDirs])];
  if (process.platform !== 'darwin') return merged;

  // On macOS, probe verified local-disk directories BEFORE any directory that
  // lives on (or symlinks onto) `/Volumes/...`, so finding `~/.local/bin/agy`
  // never even calls `stat()` on a removable-volume directory.
  const localDirs: string[] = [];
  const removableDirs: string[] = [];
  for (const dir of merged) {
    if (isPathOnMacRemovableVolumeNoTraverse(dir)) removableDirs.push(dir);
    else localDirs.push(dir);
  }
  return [...localDirs, ...removableDirs];
}

export function resolveCliBinary(kind: 'copilot' | 'agy' | 'cursor', options?: { bypassCache?: boolean }): string | null {
  const envVarName = kind === 'copilot'
    ? 'LOCAL_ROUTER_COPILOT_BIN'
    : kind === 'agy'
      ? 'LOCAL_ROUTER_AGY_BIN'
      : 'LOCAL_ROUTER_CURSOR_BIN';
  const envOverride = process.env[envVarName]?.trim();

  // Never cache env overrides across tests that mutate process.env.
  if (envOverride) {
    if (path.isAbsolute(envOverride) || envOverride.includes(path.sep) || envOverride.includes('/')) {
      return executableExists(envOverride) ? envOverride : null;
    }
    const exts = process.platform === 'win32'
      ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';').filter(Boolean)
      : [''];
    const hits: string[] = [];
    for (const dir of candidateBinaryDirs()) {
      for (const ext of exts) {
        const full = path.join(dir, envOverride.endsWith(ext) ? envOverride : `${envOverride}${ext}`);
        if (executableExists(full)) hits.push(full);
      }
    }
    return selectPreferredCliBinary(hits);
  }

  const now = Date.now();
  const cached = binaryCache.get(kind);
  if (!options?.bypassCache && cached && (now - cached.checkedAt) < BINARY_CACHE_TTL_MS) {
    return cached.path;
  }

  const defaultName = kind === 'copilot'
    ? 'copilot'
    : kind === 'agy'
      ? 'agy'
      : 'cursor-agent';
  const exts = process.platform === 'win32'
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';').filter(Boolean)
    : [''];

  const hits: string[] = [];
  for (const dir of candidateBinaryDirs()) {
    const dirRemovable = process.platform === 'darwin' && isPathOnMacRemovableVolumeNoTraverse(dir);
    if (dirRemovable && hits.length > 0 && !isMacRemovableVolumePath(hits[hits.length - 1])) {
      break;
    }
    for (const ext of exts) {
      const full = path.join(dir, `${defaultName}${ext}`);
      // Avoid stat()-ing a symlink pointing onto /Volumes/... when checking local dirs.
      if (!dirRemovable && process.platform === 'darwin' && isPathOnMacRemovableVolumeNoTraverse(full)) {
        hits.push(full);
        continue;
      }
      if (executableExists(full)) {
        hits.push(full);
        if (!isMacRemovableVolumePath(full)) break;
      }
    }
    if (hits.length > 0 && !isMacRemovableVolumePath(hits[hits.length - 1])) {
      break;
    }
  }
  const found = selectPreferredCliBinary(hits);

  binaryCache.set(kind, { path: found, checkedAt: now });
  return found;
}

// ---------------------------------------------------------------------------
// Auth & Status Detection
// ---------------------------------------------------------------------------

function parseJsonc(raw: string): any {
  const stripped = raw
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  return JSON.parse(stripped);
}

/**
 * Synchronous, non-blocking check for a signed-in GitHub Copilot CLI session.
 * Never reads or returns any token secret — only non-secret user metadata.
 */
export function detectCopilotCliStatus(options?: {
  hasRouterOAuth?: boolean;
  routerAccountLabel?: string;
}): CopilotCliStatus {
  const binaryPath = resolveCliBinary('copilot');
  const installed = Boolean(binaryPath);

  if (options?.hasRouterOAuth) {
    return {
      installed,
      binaryPath,
      authenticated: true,
      accountLabel: options.routerAccountLabel || 'GitHub Copilot OAuth',
      source: 'oauth'
    };
  }

  const envToken = process.env.COPILOT_GITHUB_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (envToken && envToken.trim()) {
    return {
      installed,
      binaryPath,
      authenticated: true,
      accountLabel: 'GitHub token (env)',
      source: 'env'
    };
  }

  const copilotHome = process.env.COPILOT_HOME || path.join(os.homedir(), '.copilot');
  const configPath = path.join(copilotHome, 'config.json');
  try {
    if (fs.existsSync(configPath)) {
      const parsed = parseJsonc(fs.readFileSync(configPath, 'utf8'));
      const last = parsed?.lastLoggedInUser || parsed?.last_logged_in_user;
      const users = Array.isArray(parsed?.loggedInUsers)
        ? parsed.loggedInUsers
        : Array.isArray(parsed?.logged_in_users)
          ? parsed.logged_in_users
          : [];
      const login = typeof last?.login === 'string' && last.login.trim()
        ? last.login.trim()
        : (typeof users[0]?.login === 'string' && users[0].login.trim() ? users[0].login.trim() : '');
      if (login) {
        return {
          installed,
          binaryPath,
          authenticated: true,
          accountLabel: `${login} (copilot CLI)`,
          source: 'config'
        };
      }
    }
  } catch {
    // Non-fatal: unparseable config falls through to unauthenticated.
  }

  return {
    installed,
    binaryPath,
    authenticated: false,
    source: 'none'
  };
}

export function detectCursorCliStatus(): CursorCliStatus {
  const binaryPath = resolveCliBinary('cursor');
  let authenticated = false;
  try {
    const configPath = path.join(os.homedir(), '.cursor', 'cli-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      authenticated = Boolean(parsed?.authInfo?.authId || parsed?.authInfo?.userId);
    }
  } catch {
    authenticated = false;
  }
  return {
    installed: Boolean(binaryPath),
    binaryPath,
    authenticated
  };
}

export function getCachedAntigravityCliStatus(): AntigravityCliStatus | null {
  return agyStatusCache;
}

export function isAntigravityCliConfiguredSync(): boolean {
  const binaryPath = resolveCliBinary('agy');
  if (!binaryPath) return false;
  if (agyStatusCache) return agyStatusCache.authenticated;
  // Trigger a background probe without blocking the event loop.
  if (!process.env.NODE_TEST_CONTEXT) {
    void detectAntigravityCliStatusAsync().catch(() => {});
  }
  return false;
}

export async function detectAntigravityCliStatusAsync(options?: {
  force?: boolean;
}): Promise<AntigravityCliStatus> {
  const now = Date.now();
  if (!options?.force && agyStatusCache && (now - agyStatusCache.checkedAt) < STATUS_CACHE_TTL_MS) {
    return agyStatusCache;
  }
  if (!options?.force && agyStatusInFlight) {
    return agyStatusInFlight;
  }

  const binaryPath = resolveCliBinary('agy', { bypassCache: options?.force });
  if (!binaryPath) {
    const status: AntigravityCliStatus = {
      installed: false,
      binaryPath: null,
      authenticated: false,
      checkedAt: Date.now()
    };
    agyStatusCache = status;
    return status;
  }

  const promise = (async (): Promise<AntigravityCliStatus> => {
    try {
      const { stdout, stderr } = await execCliFile(
        binaryPath,
        ['login', '--status'],
        {
          timeout: STATUS_PROBE_TIMEOUT_MS,
          maxBuffer: 512 * 1024,
          env: buildIsolatedCliEnv('agy')
        }
      );
      const combined = sanitizeText(`${stdout || ''} ${stderr || ''}`, 240);
      const match = /signed in as\s+([^\r\n]+)/i.exec(combined);
      const accountLabel = match ? match[1].replace(/\.$/, '').trim() : 'Antigravity CLI';
      const status: AntigravityCliStatus = {
        installed: true,
        binaryPath,
        authenticated: true,
        accountLabel,
        checkedAt: Date.now()
      };
      agyStatusCache = status;
      return status;
    } catch (error: any) {
      const detail = sanitizeText(error?.stderr || error?.stdout || error?.message || '', 200);
      const status: AntigravityCliStatus = {
        installed: true,
        binaryPath,
        authenticated: false,
        checkedAt: Date.now(),
        ...(detail ? { error: detail } : {})
      };
      agyStatusCache = status;
      return status;
    } finally {
      agyStatusInFlight = null;
    }
  })();

  agyStatusInFlight = promise;
  return promise;
}

// ---------------------------------------------------------------------------
// Antigravity Live Models (`agy models`) & Quota (`agy usage --json`)
// ---------------------------------------------------------------------------

function inferAntigravityModelSpecs(id: string): {
  contextLength: number;
  outputTokens: number;
  supportsImages: boolean;
  supportsReasoning: boolean;
} {
  const lower = id.toLowerCase();
  if (lower.startsWith('claude-')) {
    return {
      contextLength: 200_000,
      outputTokens: 64_000,
      supportsImages: true,
      supportsReasoning: true
    };
  }
  if (lower.startsWith('gpt-')) {
    return {
      contextLength: 200_000,
      outputTokens: 64_000,
      supportsImages: true,
      supportsReasoning: true
    };
  }
  // Gemini 4 Neon / Carbon / Helium / Hydrogen / Orchestrator (1M context class)
  return {
    contextLength: 1_048_576,
    outputTokens: 65_536,
    supportsImages: true,
    supportsReasoning: true
  };
}

/**
 * Parse `agy models` stdout (strips terminal spinner `\r` frames and ANSI escapes).
 * Expected lines: `<slug>   <Display Name>`
 */
export function parseAgyModelsOutput(rawStdout: string): AntigravityDiscoveredModel[] {
  const cleaned = String(rawStdout || '')
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');

  const seen = new Set<string>();
  const models: AntigravityDiscoveredModel[] = [];

  for (const rawLine of cleaned.split('\n')) {
    // Take only text after the final carriage return so spinner frames drop cleanly.
    const segments = rawLine.split('\r');
    const line = (segments[segments.length - 1] || '').trim();
    if (!line) continue;
    if (/^(fetching|available models|loading|error|usage)/i.test(line)) continue;

    // Non-TTY `agy models` separates slug and display name with a single tab (`\t`),
    // while interactive TTY output pads with two or more spaces.
    const match = /^([a-z0-9][a-z0-9._:-]{2,127})(?:\t+|\s{2,})(.+)$/.exec(line)
      || /^([a-z0-9][a-z0-9._:-]{2,127})$/.exec(line);
    if (!match) continue;
    const id = match[1].trim();
    if (!SAFE_MODEL_SLUG_RE.test(id) || seen.has(id)) continue;
    seen.add(id);

    const displayName = match[2] ? match[2].trim() : id;
    const specs = inferAntigravityModelSpecs(id);
    models.push({
      id,
      object: 'model',
      owned_by: 'antigravity',
      displayName,
      contextLength: specs.contextLength,
      outputTokens: specs.outputTokens,
      supportsTools: true,
      supportsImages: specs.supportsImages,
      supportsCache: true,
      supportsReasoning: specs.supportsReasoning,
      tier: 'subscription'
    });
  }

  return models;
}

export async function fetchAntigravityCliModels(options?: {
  force?: boolean;
}): Promise<AntigravityDiscoveredModel[]> {
  const now = Date.now();
  if (!options?.force && agyModelsCache && (now - agyModelsCache.fetchedAt) < MODELS_CACHE_TTL_MS) {
    return agyModelsCache.models;
  }
  if (!options?.force && agyModelsInFlight) {
    return agyModelsInFlight;
  }

  const binaryPath = resolveCliBinary('agy', { bypassCache: options?.force });
  if (!binaryPath) return [];

  const promise = (async (): Promise<AntigravityDiscoveredModel[]> => {
    try {
      const { stdout } = await execCliFile(
        binaryPath,
        ['models'],
        {
          timeout: MODELS_PROBE_TIMEOUT_MS,
          maxBuffer: 2 * 1024 * 1024,
          env: buildIsolatedCliEnv('agy')
        }
      );
      const models = parseAgyModelsOutput(stdout);
      agyModelsCache = { models, fetchedAt: Date.now() };
      return models;
    } catch {
      return agyModelsCache?.models ?? [];
    } finally {
      agyModelsInFlight = null;
    }
  })();

  agyModelsInFlight = promise;
  return promise;
}

export function antigravityQuotaGroupForModel(modelId: string): 'gemini' | '3p' {
  const lower = String(modelId || '').trim().toLowerCase();
  if (/^(claude|gpt|o1|o3|o4|openai|anthropic)/.test(lower)) {
    return '3p';
  }
  return 'gemini';
}

function classifyAgyQuotaGroupKey(groupName: string, buckets: AntigravityQuotaBucket[]): 'gemini' | '3p' | 'other' {
  const lower = groupName.toLowerCase();
  if (lower.includes('claude') || lower.includes('gpt') || buckets.some((b) => b.id.startsWith('3p-'))) {
    return '3p';
  }
  if (lower.includes('gemini') || buckets.some((b) => b.id.startsWith('gemini-'))) {
    return 'gemini';
  }
  return 'other';
}

/**
 * Parse `agy usage --json` output into normalized 5h/weekly quota groups.
 */
export function parseAgyUsageJson(rawStdout: string, nowMs = Date.now()): AntigravityUsageSnapshot | null {
  const text = String(rawStdout || '').trim();
  if (!text) return null;

  // Locate the JSON payload even if spinner/prefix lines preceded it.
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;

  let parsed: any;
  try {
    parsed = JSON.parse(text.slice(firstBrace, lastBrace + 1));
  } catch {
    return null;
  }

  const data = parsed?.command?.data ?? parsed?.data ?? parsed;
  const rawGroups = Array.isArray(data?.groups) ? data.groups : [];
  if (rawGroups.length === 0) return null;

  const groups: AntigravityQuotaGroup[] = [];
  for (const rawGroup of rawGroups) {
    if (!rawGroup || typeof rawGroup !== 'object') continue;
    const name = String(rawGroup.name || '').trim() || 'Antigravity';
    const rawBuckets = Array.isArray(rawGroup.buckets) ? rawGroup.buckets : [];
    const buckets: AntigravityQuotaBucket[] = rawBuckets
      .filter((b: any) => b && typeof b === 'object')
      .map((b: any) => {
        const fraction = Number(b.remaining_fraction ?? b.remainingFraction);
        return {
          id: String(b.id || b.name || 'unknown'),
          name: String(b.name || b.id || 'Limit'),
          window: String(b.window || 'unknown'),
          remainingFraction: Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 1,
          ...(typeof b.reset_time === 'string' && b.reset_time.trim() ? { resetTime: b.reset_time.trim() } : {}),
          ...(typeof b.description === 'string' && b.description.trim() ? { description: b.description.trim() } : {})
        };
      });

    const exhaustedBuckets = buckets.filter((b) => b.remainingFraction <= 0);
    let blockingResetTime: string | undefined;
    let blockingWindow: string | undefined;
    if (exhaustedBuckets.length > 0) {
      // If both 5h and weekly are exhausted, capacity only returns at the LATER reset.
      let maxTs = -1;
      for (const b of exhaustedBuckets) {
        const ts = b.resetTime ? Date.parse(b.resetTime) : Number.NaN;
        if (Number.isFinite(ts) && ts > maxTs) {
          maxTs = ts;
          blockingResetTime = b.resetTime;
          blockingWindow = b.window;
        } else if (!blockingWindow) {
          blockingWindow = b.window;
        }
      }
    }

    groups.push({
      name,
      groupKey: classifyAgyQuotaGroupKey(name, buckets),
      ...(typeof rawGroup.description === 'string' ? { description: rawGroup.description } : {}),
      buckets,
      exhausted: exhaustedBuckets.length > 0,
      ...(blockingResetTime ? { blockingResetTime } : {}),
      ...(blockingWindow ? { blockingWindow } : {})
    });
  }

  return {
    fetchedAt: nowMs,
    ...(typeof data?.description === 'string' ? { description: data.description } : {}),
    groups
  };
}

export async function fetchAntigravityCliUsage(options?: {
  force?: boolean;
}): Promise<AntigravityUsageSnapshot | null> {
  const now = Date.now();
  if (!options?.force && agyUsageCache && (now - agyUsageCache.fetchedAt) < USAGE_CACHE_TTL_MS) {
    return agyUsageCache;
  }
  if (!options?.force && agyUsageInFlight) {
    return agyUsageInFlight;
  }

  const binaryPath = resolveCliBinary('agy', { bypassCache: options?.force });
  if (!binaryPath) return null;

  const promise = (async (): Promise<AntigravityUsageSnapshot | null> => {
    try {
      const { stdout } = await execCliFile(
        binaryPath,
        ['usage', '--json'],
        {
          timeout: USAGE_PROBE_TIMEOUT_MS,
          maxBuffer: 1024 * 1024,
          env: buildIsolatedCliEnv('agy')
        }
      );
      const snapshot = parseAgyUsageJson(stdout);
      if (snapshot) {
        agyUsageCache = snapshot;
        // A successful `agy usage --json` proves the CLI is signed in; refresh
        // `agyStatusCache.checkedAt` so dashboard navigation never needs a
        // redundant `agy login --status` spawn.
        if (agyStatusCache && agyStatusCache.authenticated) {
          agyStatusCache = { ...agyStatusCache, checkedAt: Date.now() };
        }
      }
      return snapshot;
    } catch {
      return agyUsageCache;
    } finally {
      agyUsageInFlight = null;
    }
  })();

  agyUsageInFlight = promise;
  return promise;
}

export function evaluateAntigravityQuotaPreflight(
  modelId: string,
  snapshot: AntigravityUsageSnapshot | null,
  nowMs = Date.now()
): {
  allowed: true;
} | {
  allowed: false;
  retryAfterSeconds: number;
  resetTime?: string;
  groupName: string;
  window: string;
  message: string;
} {
  if (!snapshot) return { allowed: true };
  const targetGroupKey = antigravityQuotaGroupForModel(modelId);
  const group = snapshot.groups.find((g) => g.groupKey === targetGroupKey);
  if (!group || !group.exhausted) return { allowed: true };

  // If the recorded blocking reset time has ALREADY passed, allow a live probe!
  if (group.blockingResetTime) {
    const resetMs = Date.parse(group.blockingResetTime);
    if (Number.isFinite(resetMs) && resetMs <= nowMs) {
      return { allowed: true };
    }
    if (Number.isFinite(resetMs) && resetMs > nowMs) {
      const retryAfterSeconds = Math.max(30, Math.ceil((resetMs - nowMs) / 1000));
      return {
        allowed: false,
        retryAfterSeconds,
        resetTime: group.blockingResetTime,
        groupName: group.name,
        window: group.blockingWindow || 'quota',
        message: `Antigravity ${group.name} ${group.blockingWindow || 'quota'} limit exhausted (0% remaining; resets ${group.blockingResetTime}).`
      };
    }
  }

  return {
    allowed: false,
    retryAfterSeconds: 15 * 60,
    groupName: group.name,
    window: group.blockingWindow || 'quota',
    message: `Antigravity ${group.name} ${group.blockingWindow || 'quota'} limit exhausted (0% remaining).`
  };
}

export async function warmCliSubscriptionBridgesAsync(): Promise<void> {
  if (process.env.NODE_TEST_CONTEXT) return;
  try {
    const agyStatus = await detectAntigravityCliStatusAsync();
    if (agyStatus.authenticated) {
      await Promise.allSettled([
        fetchAntigravityCliModels(),
        fetchAntigravityCliUsage()
      ]);
    }
  } catch {
    // Non-blocking startup warm; never fail boot.
  }
}

export async function getSubscriptionUsageSummary(options?: {
  refresh?: boolean;
  copilotOAuthConfigured?: boolean;
  copilotOAuthLabel?: string;
  openaiOAuthConfigured?: boolean;
  openaiOAuthLabel?: string;
  openaiHasApiKey?: boolean;
}): Promise<SubscriptionUsageSummary> {
  const copilot = detectCopilotCliStatus({
    hasRouterOAuth: options?.copilotOAuthConfigured,
    routerAccountLabel: options?.copilotOAuthLabel
  });
  const cursor = detectCursorCliStatus();
  const forceRefresh = Boolean(options?.refresh);
  const now = Date.now();

  // Passive dashboard page loads (`refresh: false`):
  // Return cached Antigravity status/usage/models immediately with ZERO
  // redundant CLI subprocess bursts when caches are warm. Jumping between
  // `/config/providers` and `/config/fallback` must never fire 3 back-to-back
  // `agy` spawns (`login --status`, `usage --json`, `models`) or stall on OS
  // prompts. When warm and authenticated, only a single stale `usage --json`
  // refresh runs in the background past `USAGE_CACHE_TTL_MS` (15m), which also
  // renews `agyStatusCache.checkedAt`. Explicit `?refresh=1` still forces a
  // full live probe.
  let agyStatus: AntigravityCliStatus;
  if (!forceRefresh && agyStatusCache) {
    agyStatus = agyStatusCache;
    if (!agyStatusCache.authenticated && (now - agyStatusCache.checkedAt) >= STATUS_CACHE_TTL_MS) {
      void detectAntigravityCliStatusAsync().catch(() => {});
    }
  } else {
    agyStatus = await detectAntigravityCliStatusAsync({ force: forceRefresh });
  }

  let quota: AntigravityUsageSnapshot | null = agyUsageCache;
  let discoveredModelCount = agyModelsCache?.models.length ?? 0;

  if (agyStatus.authenticated) {
    const needBlockingUsage = forceRefresh || !agyUsageCache;
    const needBlockingModels = forceRefresh || !agyModelsCache;

    if (!needBlockingUsage && agyUsageCache && (now - agyUsageCache.fetchedAt) >= USAGE_CACHE_TTL_MS) {
      void fetchAntigravityCliUsage().catch(() => {});
    }
    if (forceRefresh && !needBlockingModels && agyModelsCache && (now - agyModelsCache.fetchedAt) >= MODELS_CACHE_TTL_MS) {
      void fetchAntigravityCliModels().catch(() => {});
    }

    if (needBlockingUsage || needBlockingModels) {
      const [usageRes, modelsRes] = await Promise.allSettled([
        needBlockingUsage ? fetchAntigravityCliUsage({ force: forceRefresh }) : Promise.resolve(agyUsageCache),
        needBlockingModels ? fetchAntigravityCliModels({ force: forceRefresh }) : Promise.resolve(agyModelsCache?.models ?? [])
      ]);
      if (usageRes.status === 'fulfilled') quota = usageRes.value;
      if (modelsRes.status === 'fulfilled') discoveredModelCount = modelsRes.value.length;
    }
  }

  const openaiAuthMode: 'oauth' | 'api-key' | 'none' = options?.openaiOAuthConfigured
    ? 'oauth'
    : options?.openaiHasApiKey
      ? 'api-key'
      : 'none';

  return {
    checkedAt: new Date().toISOString(),
    providers: {
      antigravity: {
        ...agyStatus,
        transport: 'cli-bridge',
        discoveredModelCount,
        quota,
        tierRestrictionNote: 'Runs through first-party agy CLI with separate Gemini and Claude/GPT 5h + weekly quota buckets.'
      },
      cursor: {
        ...cursor,
        transport: 'cli-bridge',
        supportsAutoModel: cursor.installed,
        tierRestrictionNote: 'Runtime inference routes through cursor-auto via cursor-agent CLI; AvailableModels endpoint remains reviewable in Providers.'
      },
      'github-copilot': {
        ...copilot,
        transport: 'cli-bridge',
        supportsAutoModel: copilot.installed,
        defaultAutoTier: defaultCopilotAutoTier(),
        autoTiers: ['balance', 'intelligence'],
        tierRestrictionNote: COPILOT_BALANCED_AUTO_NOTE
      },
      openai: {
        installed: openaiAuthMode !== 'none',
        authenticated: openaiAuthMode !== 'none',
        authMode: openaiAuthMode,
        ...(openaiAuthMode === 'oauth'
          ? { accountLabel: options?.openaiOAuthLabel || 'ChatGPT / Codex OAuth' }
          : openaiAuthMode === 'api-key'
            ? { accountLabel: 'OPENAI_API_KEY' }
            : {}),
        transport: openaiAuthMode === 'oauth'
          ? 'codex-oauth'
          : openaiAuthMode === 'api-key'
            ? 'api-key'
            : 'unconfigured',
        endpoint: openaiAuthMode === 'oauth'
          ? 'https://chatgpt.com/backend-api/codex'
          : 'https://api.openai.com/v1',
        tierRestrictionNote: 'Supports ChatGPT / Codex OAuth subscription models or direct OPENAI_API_KEY (/v1) models; review current endpoint models in Providers.'
      }
    }
  };
}

// ---------------------------------------------------------------------------
// Prompt Serialization & Deterministic Tool-Call Bridge
// ---------------------------------------------------------------------------

interface NormalizedDeclaredTool {
  name: string;
  description?: string;
  parameters?: unknown;
}

function normalizeDeclaredTools(body: any): NormalizedDeclaredTool[] {
  const out: NormalizedDeclaredTool[] = [];
  const seen = new Set<string>();

  if (Array.isArray(body?.tools)) {
    for (const tool of body.tools) {
      if (!tool || typeof tool !== 'object') continue;
      const fn = tool.function && typeof tool.function === 'object' ? tool.function : tool;
      const name = typeof fn?.name === 'string' ? fn.name.trim() : '';
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push({
        name,
        ...(typeof fn.description === 'string' && fn.description.trim() ? { description: fn.description.trim() } : {}),
        ...(fn.parameters !== undefined ? { parameters: fn.parameters } : {})
      });
    }
  }

  if (out.length === 0 && Array.isArray(body?.functions)) {
    for (const fn of body.functions) {
      if (!fn || typeof fn !== 'object') continue;
      const name = typeof fn.name === 'string' ? fn.name.trim() : '';
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push({
        name,
        ...(typeof fn.description === 'string' && fn.description.trim() ? { description: fn.description.trim() } : {}),
        ...(fn.parameters !== undefined ? { parameters: fn.parameters } : {})
      });
    }
  }

  return out;
}

function renderMessageContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return content == null ? '' : JSON.stringify(content);
  const parts: string[] = [];
  for (const part of content) {
    if (typeof part === 'string') {
      parts.push(part);
    } else if (part && typeof part === 'object') {
      const p = part as Record<string, any>;
      if (typeof p.text === 'string') {
        parts.push(p.text);
      } else if (p.type === 'tool_use' || p.type === 'function_call') {
        parts.push(`[tool_call id=${p.id || ''} name=${p.name || ''}]\n${typeof p.input === 'string' ? p.input : JSON.stringify(p.input ?? p.arguments ?? {})}`);
      } else if (p.type === 'tool_result' || p.type === 'function_result' || p.type === 'function_call_output') {
        const inner = typeof p.content === 'string' ? p.content : JSON.stringify(p.content ?? p.output ?? '');
        parts.push(`[tool_result id=${p.tool_use_id || p.call_id || ''}]\n${inner}`);
      } else if (p.type === 'image_url' || p.type === 'image' || p.type === 'input_image') {
        parts.push('[image attachment omitted in CLI text bridge]');
      } else {
        parts.push(JSON.stringify(p));
      }
    }
  }
  return parts.join('\n');
}

/** Backwards-compatible flat prompt builder (used by tests & simple chat calls). */
export function promptFromBody(body: any): string {
  const parts: string[] = [];
  if (typeof body?.system === 'string' && body.system.trim()) {
    parts.push(`[system]\n${body.system}`);
  }
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue;
    const role = String(message.role || '').toLowerCase();
    const content = renderMessageContent(message.content);
    if (role === 'system' || role === 'developer') {
      if (content) parts.push(`[system]\n${content}`);
    } else if (role === 'user') {
      if (content) parts.push(content);
    } else if (role === 'assistant') {
      const blocks: string[] = [];
      if (content) blocks.push(content);
      if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
        for (const tc of message.tool_calls) {
          const fn = tc?.function || tc;
          blocks.push(`[assistant_tool_call id=${tc?.id || ''} name=${fn?.name || ''}]\n${typeof fn?.arguments === 'string' ? fn.arguments : JSON.stringify(fn?.arguments ?? {})}`);
        }
      }
      if (blocks.length > 0) parts.push(`[assistant]\n${blocks.join('\n')}`);
    } else if (role === 'tool' || role === 'function') {
      const idPart = message.tool_call_id ? ` id=${message.tool_call_id}` : '';
      const namePart = message.name ? ` name=${message.name}` : '';
      parts.push(`[tool_result${idPart}${namePart}]\n${content}`);
    }
  }
  if (parts.length === 0 && typeof body?.prompt === 'string' && body.prompt.trim()) {
    parts.push(body.prompt);
  }
  return parts.join('\n\n') || 'Say OK';
}

export function buildCliBridgePrompt(body: any): {
  prompt: string;
  allowedToolNames: string[];
  hasTools: boolean;
} {
  const basePrompt = promptFromBody(body);
  const toolChoice = body?.tool_choice;
  const toolsDisabled = toolChoice === 'none';
  const declaredTools = toolsDisabled ? [] : normalizeDeclaredTools(body);

  if (declaredTools.length === 0) {
    return {
      prompt: basePrompt,
      allowedToolNames: [],
      hasTools: false
    };
  }

  const allowedToolNames = declaredTools.map((t) => t.name);
  let choiceRule = 'If you need to invoke one or more caller tools, emit ONLY the sentinel block below. Otherwise respond directly in plain text.';
  if (toolChoice === 'required') {
    choiceRule = 'You MUST invoke at least one of the declared caller tools and emit ONLY the sentinel block below.';
  } else if (toolChoice && typeof toolChoice === 'object') {
    const forcedName = toolChoice.function?.name || toolChoice.name;
    if (typeof forcedName === 'string' && forcedName.trim()) {
      choiceRule = `You MUST invoke the caller tool "${forcedName.trim()}" and emit ONLY the sentinel block below.`;
    }
  }

  const toolCatalogJson = JSON.stringify(declaredTools);
  const protocolPreamble = [
    '[LOCAL_ROUTER_STATELESS_TOOL_BRIDGE]',
    'You are serving an OpenAI-compatible API request behind Local Router.',
    'Do NOT run local shell commands, read/write local files, or call built-in CLI tools; the external caller executes all tools.',
    choiceRule,
    'Exact tool call format:',
    TOOL_CALL_START_SENTINEL,
    '{"tool_calls":[{"name":"<exact_declared_tool_name>","arguments":{}}]}',
    TOOL_CALL_END_SENTINEL,
    `Declared caller tools (JSON): ${toolCatalogJson}`,
    '[/LOCAL_ROUTER_STATELESS_TOOL_BRIDGE]'
  ].join('\n');

  return {
    prompt: `${protocolPreamble}\n\n${basePrompt}`,
    allowedToolNames,
    hasTools: true
  };
}

/**
 * Deterministically extract and allowlist-validate tool calls emitted by a CLI bridge.
 * Never admits a tool name absent from `allowedToolNames`.
 */
export function extractCliToolCalls(
  rawText: string,
  allowedToolNames: readonly string[]
): {
  toolCalls: OpenAiToolCall[];
  content: string | null;
} {
  const text = String(rawText || '');
  if (allowedToolNames.length === 0) {
    return { toolCalls: [], content: text };
  }

  const allowlist = new Set(allowedToolNames);
  const startIdx = text.indexOf(TOOL_CALL_START_SENTINEL);
  const endIdx = startIdx >= 0 ? text.indexOf(TOOL_CALL_END_SENTINEL, startIdx + TOOL_CALL_START_SENTINEL.length) : -1;

  let jsonCandidate: string | null = null;
  let surroundingText = text;

  if (startIdx >= 0 && endIdx > startIdx) {
    jsonCandidate = text.slice(startIdx + TOOL_CALL_START_SENTINEL.length, endIdx).trim();
    const before = text.slice(0, startIdx).trim();
    const after = text.slice(endIdx + TOOL_CALL_END_SENTINEL.length).trim();
    surroundingText = [before, after].filter(Boolean).join('\n').trim();
  } else {
    // Fallback: if the entire reply is a bare or fenced JSON object containing `tool_calls`.
    const trimmed = text.trim();
    const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
    const maybeJson = fenced ? fenced[1].trim() : trimmed;
    if (maybeJson.startsWith('{') && maybeJson.endsWith('}') && maybeJson.includes('"tool_calls"')) {
      jsonCandidate = maybeJson;
      surroundingText = '';
    }
  }

  if (!jsonCandidate) {
    return { toolCalls: [], content: text };
  }

  // Strip optional markdown code fences inside the sentinel block.
  const fencedInner = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(jsonCandidate);
  const normalizedJson = fencedInner ? fencedInner[1].trim() : jsonCandidate;

  let parsed: any;
  try {
    parsed = JSON.parse(normalizedJson);
  } catch {
    return { toolCalls: [], content: text };
  }

  const rawCalls = Array.isArray(parsed?.tool_calls) ? parsed.tool_calls : [];
  const validCalls: OpenAiToolCall[] = [];
  for (const rawCall of rawCalls) {
    if (!rawCall || typeof rawCall !== 'object') continue;
    const fn = rawCall.function && typeof rawCall.function === 'object' ? rawCall.function : rawCall;
    const name = typeof fn?.name === 'string' ? fn.name.trim() : '';
    // Fail closed: reject any tool name not explicitly declared by the caller.
    if (!name || !allowlist.has(name)) continue;

    let argsString: string;
    if (typeof fn.arguments === 'string') {
      try {
        JSON.parse(fn.arguments);
        argsString = fn.arguments;
      } catch {
        argsString = JSON.stringify({ raw: fn.arguments });
      }
    } else {
      argsString = JSON.stringify(fn.arguments ?? {});
    }

    validCalls.push({
      id: `call_cli_${crypto.randomBytes(8).toString('hex')}`,
      type: 'function',
      function: {
        name,
        arguments: argsString
      }
    });
  }

  if (validCalls.length === 0) {
    return { toolCalls: [], content: text };
  }

  return {
    toolCalls: validCalls,
    content: surroundingText ? surroundingText : null
  };
}

/** Strip trailing stat lines from legacy plain-text CLI output. */
export function stripCliStats(stdout: string): string {
  const statMarkers = /^(Changes|AI Credits|Tokens|Resume|Error:)\s/i;
  const lines = String(stdout || '').replace(/\r/g, '').split('\n');
  let end = lines.length;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].trim() === '') continue;
    if (statMarkers.test(lines[i])) end = i;
    else break;
  }
  return lines.slice(0, end).join('\n').trim();
}

// ---------------------------------------------------------------------------
// Error & Quota Reset Classification
// ---------------------------------------------------------------------------

function extractResetSecondsFromText(text: string, nowMs = Date.now()): {
  retryAfterSeconds?: number;
  resetTime?: string;
} {
  // 1. ISO-8601 timestamp (e.g. "resets 2026-12-29T23:36:02Z")
  const isoMatch = /\b(20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))\b/.exec(text);
  if (isoMatch) {
    const ts = Date.parse(isoMatch[1]);
    if (Number.isFinite(ts) && ts > nowMs) {
      return {
        retryAfterSeconds: Math.max(30, Math.ceil((ts - nowMs) / 1000)),
        resetTime: isoMatch[1]
      };
    }
  }

  // 2. Relative duration (e.g. "in 5 minutes", "for 2 hours", "in 45 seconds")
  const relMatch = /(?:in|after|for|resets?\s+in)\s+(\d+)\s*(second|sec|minute|min|hour|hr|day)s?\b/i.exec(text);
  if (relMatch) {
    const n = Number(relMatch[1]);
    const unit = relMatch[2].toLowerCase();
    const mult = unit.startsWith('sec') ? 1
      : unit.startsWith('min') ? 60
        : unit.startsWith('hour') || unit.startsWith('hr') ? 3600
          : 86400;
    if (Number.isFinite(n) && n > 0) {
      return { retryAfterSeconds: Math.min(n * mult, 24 * 3600) };
    }
  }

  return {};
}

/**
 * Antigravity CLI fetches its available-model catalog over the network at startup;
 * during a brief offline or DNS outage it prints "model <id> is not recognized as
 * a known model or custom model in settings" even for valid models. When the exact
 * model slug was already verified in `agyModelsCache`, downgrade that error to a
 * transient 503 instead of falsely quarantining it as a permanent 404.
 */
export function shouldDowngradeAgyUnknownModelError(
  rawMessage: string,
  modelId: string,
  knownModels: ReadonlyArray<{ id: string }> | null | undefined
): boolean {
  if (!rawMessage || !modelId || !Array.isArray(knownModels) || knownModels.length === 0) {
    return false;
  }
  if (!/not recognized as a known model/i.test(rawMessage)) {
    return false;
  }
  const needle = modelId.trim().toLowerCase();
  return knownModels.some((m) => String(m?.id || '').trim().toLowerCase() === needle);
}

export function classifyCliBridgeError(
  provider: CliSubscriptionProvider,
  rawMessage: string,
  exitCode?: number | null
): {
  errorType: CliBridgeErrorType;
  status: number;
  retryAfterSeconds?: number;
  resetTime?: string;
  message: string;
} {
  const cleaned = sanitizeText(rawMessage, 360) || `${provider} CLI bridge failed (exit ${exitCode ?? 'unknown'})`;
  const lower = cleaned.toLowerCase();
  const reset = extractResetSecondsFromText(cleaned);

  if (
    /not logged in|authentication required|unauthorized|login required|sign in|invalid token|expired token|copilot login|agy login|\b401\b/.test(lower)
  ) {
    return {
      errorType: 'upstream_http_auth',
      status: 401,
      message: cleaned
    };
  }

  if (
    /invalid model|unknown model|not recognized as a known model|model_not_supported|model not found|not available on your plan/.test(lower)
  ) {
    return {
      errorType: 'upstream_model_not_found',
      status: 404,
      message: cleaned
    };
  }

  if (
    /weekly rate limit|weekly limit|plan:\s*100%|quota exceeded|quota exhausted|out of quota|ai credit|credit limit|out of prepaid|spending limit|usage limit|monthly limit|five hour limit|5-hour limit|limit reached/.test(lower)
  ) {
    return {
      errorType: 'upstream_http_quota',
      status: 429,
      ...reset,
      message: cleaned
    };
  }

  if (
    /rate limit|too many requests|429|pausing .* messages|try again later|overloaded|resource_exhausted/.test(lower)
  ) {
    return {
      errorType: 'upstream_http_rate_limit',
      status: 429,
      ...reset,
      message: cleaned
    };
  }

  if (/timed out|timeout|econnrefused|enoent|not found on path/.test(lower)) {
    return {
      errorType: 'upstream_http_unavailable',
      status: 503,
      message: cleaned
    };
  }

  return {
    errorType: 'upstream_http',
    status: 502,
    ...reset,
    message: cleaned
  };
}

// ---------------------------------------------------------------------------
// NDJSON Event Parsers (Copilot CLI & Antigravity CLI)
// ---------------------------------------------------------------------------

export type ParsedCopilotEvent =
  | { kind: 'auto_resolved'; chosenModel: string; routingMethod?: string }
  | { kind: 'delta'; text: string }
  | { kind: 'assistant_message'; content: string; model?: string; outputTokens?: number; reasoningText?: string }
  | { kind: 'usage'; promptTokens?: number; cacheRead?: number; outputTokens?: number; model?: string }
  | { kind: 'error'; message: string }
  | { kind: 'result'; exitCode: number; error?: string }
  | { kind: 'ignore' };

export function parseCopilotJsonlEvent(line: string): ParsedCopilotEvent {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith('{')) return { kind: 'ignore' };
  let obj: any;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return { kind: 'ignore' };
  }

  const type = String(obj?.type || '');
  const data = obj?.data && typeof obj.data === 'object' ? obj.data : {};

  if (type === 'session.auto_mode_resolved' && typeof data.chosenModel === 'string') {
    return {
      kind: 'auto_resolved',
      chosenModel: data.chosenModel,
      routingMethod: typeof data.routingMethod === 'string' ? data.routingMethod : undefined
    };
  }

  if (type === 'assistant.message_delta' && typeof data.deltaContent === 'string' && data.deltaContent.length > 0) {
    return { kind: 'delta', text: data.deltaContent };
  }

  if (type === 'assistant.message') {
    return {
      kind: 'assistant_message',
      content: typeof data.content === 'string' ? data.content : '',
      model: typeof data.model === 'string' ? data.model : undefined,
      outputTokens: typeof data.outputTokens === 'number' ? data.outputTokens : undefined,
      reasoningText: typeof data.reasoningText === 'string' && data.reasoningText ? data.reasoningText : undefined
    };
  }

  if (type === 'session.usage_checkpoint') {
    const breakStates = Array.isArray(data.promptCacheBreakState) ? data.promptCacheBreakState : [];
    for (const entry of breakStates) {
      const modelsObj = entry?.models && typeof entry.models === 'object' ? entry.models : {};
      const lastModel = typeof entry?.lastActiveModel === 'string' ? entry.lastActiveModel : Object.keys(modelsObj)[0];
      const modelMetrics = lastModel ? modelsObj[lastModel] : undefined;
      if (modelMetrics && typeof modelMetrics === 'object') {
        return {
          kind: 'usage',
          model: lastModel,
          promptTokens: typeof modelMetrics.prompt_tokens === 'number' ? modelMetrics.prompt_tokens : undefined,
          cacheRead: typeof modelMetrics.cache_read === 'number' ? modelMetrics.cache_read : undefined
        };
      }
    }
    return { kind: 'ignore' };
  }

  if (type === 'session.error' || type === 'error') {
    const msg = data.message || data.error || obj.error || obj.message || 'Copilot CLI reported a session error.';
    return { kind: 'error', message: String(msg) };
  }

  if (type === 'result') {
    const exitCode = typeof obj.exitCode === 'number' ? obj.exitCode : 0;
    const err = typeof obj.error === 'string' ? obj.error : undefined;
    return { kind: 'result', exitCode, error: err };
  }

  return { kind: 'ignore' };
}

export type ParsedAgyEvent =
  | { kind: 'delta'; text: string }
  | { kind: 'usage'; usage: CliBridgeUsage }
  | { kind: 'result'; status: string; response: string; error?: string; usage?: CliBridgeUsage }
  | { kind: 'ignore' };

function normalizeAgyUsage(raw: any): CliBridgeUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const prompt = Number(raw.input_tokens) || 0;
  const completion = Number(raw.output_tokens) || 0;
  const total = Number(raw.total_tokens) || (prompt + completion);
  const cacheRead = Number(raw.cache_read_tokens) || 0;
  const thinking = Number(raw.thinking_tokens) || 0;
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: total,
    ...(cacheRead > 0 ? { prompt_tokens_details: { cached_tokens: cacheRead } } : {}),
    ...(thinking > 0 ? { completion_tokens_details: { reasoning_tokens: thinking } } : {})
  };
}

export function parseAgyStreamJsonEvent(line: string): ParsedAgyEvent {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith('{')) return { kind: 'ignore' };
  let obj: any;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return { kind: 'ignore' };
  }

  if (obj.event === 'step_update' && obj.step_update && typeof obj.step_update === 'object') {
    const step = obj.step_update;
    if (step.step_type === 'agent_response' && typeof step.text_delta === 'string' && step.text_delta.length > 0) {
      return { kind: 'delta', text: step.text_delta };
    }
    const usage = normalizeAgyUsage(step.usage);
    if (usage) return { kind: 'usage', usage };
    return { kind: 'ignore' };
  }

  if (obj.event === 'result' && obj.result && typeof obj.result === 'object') {
    const res = obj.result;
    return {
      kind: 'result',
      status: String(res.status || 'ERROR'),
      response: typeof res.response === 'string' ? res.response : '',
      error: typeof res.error === 'string' && res.error.trim() ? res.error.trim() : undefined,
      usage: normalizeAgyUsage(res.usage)
    };
  }

  return { kind: 'ignore' };
}

// ---------------------------------------------------------------------------
// OpenAI Response & SSE Builders
// ---------------------------------------------------------------------------

function buildOpenAiCompletionResponse(params: {
  completionId: string;
  model: string;
  content: string | null;
  reasoningText?: string;
  toolCalls: OpenAiToolCall[];
  usage: CliBridgeUsage;
  stream: boolean;
  includeUsageInStream: boolean;
}): globalThis.Response {
  const created = Math.floor(Date.now() / 1000);
  const finishReason = params.toolCalls.length > 0 ? 'tool_calls' : 'stop';

  if (!params.stream) {
    const message: Record<string, unknown> = {
      role: 'assistant',
      content: params.toolCalls.length > 0 ? params.content : (params.content ?? '')
    };
    if (params.reasoningText) message.reasoning_content = params.reasoningText;
    if (params.toolCalls.length > 0) message.tool_calls = params.toolCalls;

    return new globalThis.Response(JSON.stringify({
      id: params.completionId,
      object: 'chat.completion',
      created,
      model: params.model,
      choices: [{
        index: 0,
        message,
        finish_reason: finishReason
      }],
      usage: params.usage
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  const frames: string[] = [];
  if (params.content) {
    frames.push(`data: ${JSON.stringify({
      id: params.completionId,
      object: 'chat.completion.chunk',
      created,
      model: params.model,
      choices: [{
        index: 0,
        delta: {
          role: 'assistant',
          content: params.content,
          ...(params.reasoningText ? { reasoning_content: params.reasoningText } : {})
        },
        finish_reason: null
      }]
    })}\n\n`);
  }

  if (params.toolCalls.length > 0) {
    const deltaToolCalls = params.toolCalls.map((tc, index) => ({
      index,
      id: tc.id,
      type: 'function',
      function: {
        name: tc.function.name,
        arguments: tc.function.arguments
      }
    }));
    frames.push(`data: ${JSON.stringify({
      id: params.completionId,
      object: 'chat.completion.chunk',
      created,
      model: params.model,
      choices: [{
        index: 0,
        delta: {
          ...(params.content ? {} : { role: 'assistant', content: null }),
          tool_calls: deltaToolCalls
        },
        finish_reason: null
      }]
    })}\n\n`);
  }

  frames.push(`data: ${JSON.stringify({
    id: params.completionId,
    object: 'chat.completion.chunk',
    created,
    model: params.model,
    choices: [{ index: 0, delta: {}, finish_reason: finishReason }]
  })}\n\n`);

  if (params.includeUsageInStream) {
    frames.push(`data: ${JSON.stringify({
      id: params.completionId,
      object: 'chat.completion.chunk',
      created,
      model: params.model,
      choices: [],
      usage: params.usage
    })}\n\n`);
  }
  frames.push('data: [DONE]\n\n');

  return new globalThis.Response(frames.join(''), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' }
  });
}

function createIsolatedWorkDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-cli-bridge-'));
  try {
    fs.chmodSync(dir, 0o700);
  } catch { /* ignore on platforms without POSIX chmod */ }
  return dir;
}

function removeIsolatedWorkDir(dir: string | null): void {
  if (!dir) return;
  const resolved = path.resolve(dir);
  const tmpRoot = path.resolve(os.tmpdir());
  // Containment invariant: only ever delete our own temp dir strictly inside os.tmpdir().
  if (!resolved.startsWith(tmpRoot + path.sep) || !path.basename(resolved).startsWith('lr-cli-bridge-')) {
    return;
  }
  try {
    fs.rmSync(resolved, { recursive: true, force: true });
  } catch { /* best effort cleanup */ }
}

function killChildSafely(child: ReturnType<typeof spawn> | null): void {
  if (!child || child.killed || child.exitCode !== null) return;
  try {
    child.kill('SIGTERM');
    const forceTimer = setTimeout(() => {
      try {
        if (child.exitCode === null) child.kill('SIGKILL');
      } catch { /* already gone */ }
    }, 2_000);
    forceTimer.unref?.();
  } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// 1. GitHub Copilot CLI Bridge (`copilot --model auto` & CLI models)
// ---------------------------------------------------------------------------

export async function runCopilotCliBridge(
  body: any,
  actualModel: string,
  targetModelName: string,
  stream: boolean,
  requestStartedAt: number
): Promise<CliBridgeAttemptResult> {
  const spec = parseCopilotModelSpec(actualModel);
  if (!spec) {
    return {
      ok: false,
      error: {
        errorType: 'upstream_model_not_found',
        status: 400,
        providerName: 'github-copilot',
        actualModel,
        message: `Invalid Copilot CLI model identifier "${sanitizeText(actualModel, 80)}".`
      }
    };
  }

  const binary = resolveCliBinary('copilot');
  if (!binary) {
    return {
      ok: false,
      error: {
        errorType: 'upstream_http_unavailable',
        status: 503,
        providerName: 'github-copilot',
        actualModel,
        message: 'GitHub Copilot CLI (`copilot`) was not found on PATH. Install GitHub Copilot CLI and run `copilot login`.'
      }
    };
  }

  const { prompt, allowedToolNames, hasTools } = buildCliBridgePrompt(body);
  const effort = extractReasoningEffort(body);
  const timeoutMs = bridgeTimeoutMs();
  const completionId = `copilot-cli-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const includeUsageInStream = Boolean(body?.stream_options?.include_usage);
  const liveStreamMode = stream && !hasTools;

  const args: string[] = [
    '--model', spec.model,
    '--output-format', 'json',
    '--no-custom-instructions',
    '--disable-builtin-mcps',
    '--no-ask-user',
    '--no-auto-update',
    '--available-tools', '',
    '--disallow-temp-dir'
  ];
  if (spec.autoTier) {
    args.push('--auto-tier', spec.autoTier);
  }
  // Copilot's `auto` model explicitly rejects `--reasoning-effort` (verified live
  // on copilot 1.0.129); only pass reasoning effort for explicit non-auto models.
  if (effort && spec.model !== 'auto') {
    args.push('--reasoning-effort', effort);
  }

  let workDir: string | null = null;
  try {
    workDir = createIsolatedWorkDir();
  } catch (error: any) {
    return {
      ok: false,
      error: {
        errorType: 'upstream_http_unavailable',
        status: 503,
        providerName: 'github-copilot',
        actualModel,
        message: `Failed to create isolated temp dir for Copilot CLI: ${sanitizeText(error?.message || error, 160)}`
      }
    };
  }

  let child: ReturnType<typeof spawn>;
  try {
    const inv = resolveSpawnInvocation(binary, args);
    child = spawn(inv.command, inv.args, {
      cwd: workDir,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildIsolatedCliEnv('copilot')
    });
  } catch (error: any) {
    removeIsolatedWorkDir(workDir);
    return {
      ok: false,
      error: {
        errorType: 'upstream_http_unavailable',
        status: 503,
        providerName: 'github-copilot',
        actualModel,
        message: `Failed to launch Copilot CLI: ${sanitizeText(error?.message || error, 180)}`
      }
    };
  }

  // Pipe prompt over stdin so arbitrarily large agent histories never hit E2BIG / Windows 32KB argv limit.
  child.stdin!.on('error', () => { /* child may exit early on auth/quota error */ });
  child.stdin!.end(prompt, 'utf8');

  return new Promise<CliBridgeAttemptResult>((resolve) => {
    let settled = false;
    let streamStarted = false;
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    const encoder = new TextEncoder();

    let stdoutBuffer = '';
    let stderrText = '';
    let accumulatedDeltas = '';
    let finalAssistantContent: string | null = null;
    let reasoningText: string | undefined;
    let resolvedUpstreamModel: string | undefined;
    let promptTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let sessionError: string | null = null;
    let sentRoleChunk = false;

    const cleanup = () => {
      clearTimeout(timer);
      removeIsolatedWorkDir(workDir);
      workDir = null;
    };

    const emitSseFrame = (obj: unknown) => {
      if (!streamController) return;
      try {
        streamController.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      } catch { /* stream closed */ }
    };

    const startLiveStreamIfNeeded = () => {
      if (streamStarted || settled) return;
      streamStarted = true;
      settled = true;

      const readable = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller;
        },
        cancel() {
          killChildSafely(child);
          cleanup();
        }
      });

      const response = new globalThis.Response(readable, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      });

      resolve({
        ok: true,
        value: {
          providerName: 'github-copilot',
          actualModel,
          servedModelId: targetModelName,
          requestBody: body,
          response,
          resolvedUpstreamModel,
          elapsedMs: Date.now() - requestStartedAt
        }
      });
    };

    const finishWithError = (rawErr: string, exitCode?: number | null) => {
      cleanup();
      const classified = classifyCliBridgeError('github-copilot', rawErr, exitCode);
      if (streamStarted && streamController) {
        try {
          streamController.enqueue(encoder.encode(`data: ${JSON.stringify({ error: { message: classified.message, type: classified.errorType } })}\n\n`));
          streamController.enqueue(encoder.encode('data: [DONE]\n\n'));
          streamController.close();
        } catch { /* already closed */ }
        return;
      }
      if (settled) return;
      settled = true;
      resolve({
        ok: false,
        error: {
          errorType: classified.errorType,
          status: classified.status,
          providerName: 'github-copilot',
          actualModel,
          message: classified.message,
          responseText: classified.message,
          ...(classified.retryAfterSeconds != null ? { responseHeaders: { 'retry-after': String(classified.retryAfterSeconds) } } : {})
        }
      });
    };

    const timer = setTimeout(() => {
      killChildSafely(child);
      finishWithError(`Copilot CLI bridge timed out after ${Math.round(timeoutMs / 1000)}s.`, null);
    }, timeoutMs);
    timer.unref?.();

    const handleLine = (line: string) => {
      const ev = parseCopilotJsonlEvent(line);
      switch (ev.kind) {
        case 'auto_resolved':
          resolvedUpstreamModel = ev.chosenModel;
          break;
        case 'delta': {
          accumulatedDeltas += ev.text;
          if (liveStreamMode) {
            startLiveStreamIfNeeded();
            const created = Math.floor(Date.now() / 1000);
            const delta: Record<string, unknown> = { content: ev.text };
            if (!sentRoleChunk) {
              delta.role = 'assistant';
              sentRoleChunk = true;
            }
            emitSseFrame({
              id: completionId,
              object: 'chat.completion.chunk',
              created,
              model: resolvedUpstreamModel || actualModel,
              choices: [{ index: 0, delta, finish_reason: null }]
            });
          }
          break;
        }
        case 'assistant_message':
          if (ev.content) finalAssistantContent = ev.content;
          if (ev.model) resolvedUpstreamModel = ev.model;
          if (ev.outputTokens) outputTokens = ev.outputTokens;
          if (ev.reasoningText) reasoningText = ev.reasoningText;
          break;
        case 'usage':
          if (ev.model && !resolvedUpstreamModel) resolvedUpstreamModel = ev.model;
          if (ev.promptTokens) promptTokens = ev.promptTokens;
          if (ev.cacheRead) cacheReadTokens = ev.cacheRead;
          break;
        case 'error':
          sessionError = ev.message;
          break;
        case 'result':
          if (ev.error) sessionError = ev.error;
          break;
        default:
          break;
      }
    };

    child.stdout!.on('data', (chunk: Buffer) => {
      stdoutBuffer += chunk.toString('utf8');
      let nl = stdoutBuffer.indexOf('\n');
      while (nl !== -1) {
        const line = stdoutBuffer.slice(0, nl);
        stdoutBuffer = stdoutBuffer.slice(nl + 1);
        handleLine(line);
        nl = stdoutBuffer.indexOf('\n');
      }
    });

    child.stderr!.on('data', (chunk: Buffer) => {
      if (stderrText.length < 8192) {
        stderrText += chunk.toString('utf8');
      }
    });

    child.on('error', (err) => {
      finishWithError(`Failed to spawn Copilot CLI: ${err?.message || err}`, null);
    });

    child.on('close', (code) => {
      if (stdoutBuffer.trim()) {
        handleLine(stdoutBuffer);
        stdoutBuffer = '';
      }

      const rawContent = finalAssistantContent ?? accumulatedDeltas;
      if (sessionError || (code !== 0 && !rawContent)) {
        finishWithError(sessionError || stderrText || `Copilot CLI exited with status ${code}`, code);
        return;
      }

      const finalText = rawContent.trim();
      if (!finalText) {
        finishWithError(stderrText || 'Copilot CLI returned an empty response.', code);
        return;
      }

      const usage: CliBridgeUsage = {
        prompt_tokens: promptTokens > 0 ? promptTokens : Math.max(1, Math.ceil(prompt.length / 4)),
        completion_tokens: outputTokens > 0 ? outputTokens : Math.max(1, Math.ceil(finalText.length / 4)),
        total_tokens: (promptTokens > 0 ? promptTokens : Math.max(1, Math.ceil(prompt.length / 4)))
          + (outputTokens > 0 ? outputTokens : Math.max(1, Math.ceil(finalText.length / 4))),
        ...(cacheReadTokens > 0 ? { prompt_tokens_details: { cached_tokens: cacheReadTokens } } : {})
      };

      cleanup();

      if (streamStarted && streamController) {
        const created = Math.floor(Date.now() / 1000);
        emitSseFrame({
          id: completionId,
          object: 'chat.completion.chunk',
          created,
          model: resolvedUpstreamModel || actualModel,
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
        });
        if (includeUsageInStream) {
          emitSseFrame({
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model: resolvedUpstreamModel || actualModel,
            choices: [],
            usage
          });
        }
        try {
          streamController.enqueue(encoder.encode('data: [DONE]\n\n'));
          streamController.close();
        } catch { /* already closed */ }
        return;
      }

      if (settled) return;
      settled = true;

      const extracted = hasTools
        ? extractCliToolCalls(finalText, allowedToolNames)
        : { toolCalls: [], content: finalText };

      const response = buildOpenAiCompletionResponse({
        completionId,
        model: resolvedUpstreamModel || actualModel,
        content: extracted.content,
        reasoningText,
        toolCalls: extracted.toolCalls,
        usage,
        stream,
        includeUsageInStream
      });

      resolve({
        ok: true,
        value: {
          providerName: 'github-copilot',
          actualModel,
          servedModelId: targetModelName,
          requestBody: body,
          response,
          resolvedUpstreamModel,
          elapsedMs: Date.now() - requestStartedAt
        }
      });
    });
  });
}

// ---------------------------------------------------------------------------
// 2. Google Antigravity CLI Bridge (`agy --input-format stream-json`)
// ---------------------------------------------------------------------------

const AGY_ISOLATED_SETTINGS = Object.freeze({
  agentMode: '',
  toolPermission: 'strict',
  enableTerminalSandbox: true,
  allowNonWorkspaceAccess: false,
  disableSlashCommands: true,
  modelProvider: '',
  permissions: {
    deny: [
      'command(*)',
      'read_file(*)',
      'write_file(*)',
      'read_url(*)',
      'execute_url(*)',
      'mcp(*)'
    ]
  }
});

export async function runAntigravityCliBridge(
  body: any,
  actualModel: string,
  targetModelName: string,
  stream: boolean,
  requestStartedAt: number
): Promise<CliBridgeAttemptResult> {
  const safeModel = sanitizeCliModelSlug(actualModel);
  if (!safeModel) {
    return {
      ok: false,
      error: {
        errorType: 'upstream_model_not_found',
        status: 400,
        providerName: 'antigravity',
        actualModel,
        message: `Invalid Antigravity CLI model identifier "${sanitizeText(actualModel, 80)}".`
      }
    };
  }

  const binary = resolveCliBinary('agy');
  if (!binary) {
    return {
      ok: false,
      error: {
        errorType: 'upstream_http_unavailable',
        status: 503,
        providerName: 'antigravity',
        actualModel,
        message: 'Antigravity CLI (`agy`) was not found on PATH. Install Antigravity CLI and sign in with `agy login`.'
      }
    };
  }

  // Bucket-aware quota preflight: if the model's 5h or weekly bucket is already
  // at 0% (and its reset_time is still in the future), fail fast with exact
  // Retry-After so Local Router parks only that bucket and rolls to the next subscription.
  const preflight = evaluateAntigravityQuotaPreflight(safeModel, agyUsageCache);
  if (!preflight.allowed) {
    return {
      ok: false,
      error: {
        errorType: 'upstream_http_quota',
        status: 429,
        providerName: 'antigravity',
        actualModel: safeModel,
        message: preflight.message,
        responseText: preflight.message,
        responseHeaders: { 'retry-after': String(preflight.retryAfterSeconds) }
      }
    };
  }

  const { prompt, allowedToolNames, hasTools } = buildCliBridgePrompt(body);
  const effort = extractReasoningEffort(body);
  const timeoutMs = bridgeTimeoutMs();
  const timeoutSec = Math.max(10, Math.ceil(timeoutMs / 1000));
  const completionId = `agy-cli-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const includeUsageInStream = Boolean(body?.stream_options?.include_usage);
  const liveStreamMode = stream && !hasTools;

  let workDir: string | null = null;
  let settingsPath = '';
  try {
    workDir = createIsolatedWorkDir();
    settingsPath = path.join(workDir, 'settings.json');
    fs.writeFileSync(settingsPath, `${JSON.stringify(AGY_ISOLATED_SETTINGS)}\n`, { encoding: 'utf8', mode: 0o600 });
  } catch (error: any) {
    removeIsolatedWorkDir(workDir);
    return {
      ok: false,
      error: {
        errorType: 'upstream_http_unavailable',
        status: 503,
        providerName: 'antigravity',
        actualModel: safeModel,
        message: `Failed to initialize isolated settings for Antigravity CLI: ${sanitizeText(error?.message || error, 160)}`
      }
    };
  }

  const args: string[] = [
    '--model', safeModel,
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--disable-slash-commands',
    '--no-server',
    '--print-timeout', `${timeoutSec}s`,
    '--settings', settingsPath
  ];
  // Antigravity model slugs ending in an effort suffix (e.g. `-low`, `-high`,
  // `-xhigh`) or orchestrator slugs reject `--effort` with a conflict error
  // (verified live on agy 1.6.5). Only pass `--effort` for bare model families.
  const modelEncodesEffort = /(?:-(?:low|medium|high|xhigh|max)|orchestrator(?:-[a-z0-9]+)?)$/i.test(safeModel);
  if (!modelEncodesEffort && effort && effort !== 'none' && effort !== 'minimal') {
    args.push('--effort', effort);
  }

  let child: ReturnType<typeof spawn>;
  try {
    const inv = resolveSpawnInvocation(binary, args);
    child = spawn(inv.command, inv.args, {
      cwd: workDir,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildIsolatedCliEnv('agy')
    });
  } catch (error: any) {
    removeIsolatedWorkDir(workDir);
    return {
      ok: false,
      error: {
        errorType: 'upstream_http_unavailable',
        status: 503,
        providerName: 'antigravity',
        actualModel: safeModel,
        message: `Failed to launch Antigravity CLI: ${sanitizeText(error?.message || error, 180)}`
      }
    };
  }

  // Send prompt as stream-json NDJSON on stdin (zero argv size cap) and close stdin so agy exits after the turn.
  const inputPayload = `${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`;
  child.stdin!.on('error', () => { /* child may exit early on auth/model error */ });
  child.stdin!.end(inputPayload, 'utf8');

  return new Promise<CliBridgeAttemptResult>((resolve) => {
    let settled = false;
    let streamStarted = false;
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    const encoder = new TextEncoder();

    let stdoutBuffer = '';
    let stderrText = '';
    let accumulatedDeltas = '';
    let finalResponseText: string | null = null;
    let finalStatus = '';
    let finalError: string | null = null;
    let usage: CliBridgeUsage | undefined;
    let sentRoleChunk = false;

    const cleanup = () => {
      clearTimeout(timer);
      removeIsolatedWorkDir(workDir);
      workDir = null;
    };

    const emitSseFrame = (obj: unknown) => {
      if (!streamController) return;
      try {
        streamController.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      } catch { /* stream closed */ }
    };

    const startLiveStreamIfNeeded = () => {
      if (streamStarted || settled) return;
      streamStarted = true;
      settled = true;

      const readable = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller;
        },
        cancel() {
          killChildSafely(child);
          cleanup();
        }
      });

      const response = new globalThis.Response(readable, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      });

      resolve({
        ok: true,
        value: {
          providerName: 'antigravity',
          actualModel: safeModel,
          servedModelId: targetModelName,
          requestBody: body,
          response,
          resolvedUpstreamModel: safeModel,
          elapsedMs: Date.now() - requestStartedAt
        }
      });
    };

    const finishWithError = async (rawErr: string, exitCode?: number | null) => {
      cleanup();
      let classified = classifyCliBridgeError('antigravity', rawErr, exitCode);
      if (
        classified.errorType === 'upstream_model_not_found'
        && shouldDowngradeAgyUnknownModelError(rawErr, safeModel, agyModelsCache?.models)
      ) {
        classified = {
          errorType: 'upstream_http_unavailable',
          status: 503,
          message: `Antigravity CLI temporarily could not validate known model "${safeModel}" (transient offline or catalog fetch failure): ${classified.message}`
        };
      }
      let retryAfterSeconds = classified.retryAfterSeconds;

      // On quota or rate-limit errors, refresh `agy usage --json` so we capture the
      // exact 5h/weekly reset_time header for healthRegistry cooldowns.
      if (
        (classified.errorType === 'upstream_http_quota' || classified.errorType === 'upstream_http_rate_limit')
        && !streamStarted
      ) {
        const refreshedUsage = await fetchAntigravityCliUsage({ force: true }).catch(() => null);
        const evaluated = evaluateAntigravityQuotaPreflight(safeModel, refreshedUsage);
        if (!evaluated.allowed) {
          retryAfterSeconds = evaluated.retryAfterSeconds;
        }
      }

      if (streamStarted && streamController) {
        try {
          streamController.enqueue(encoder.encode(`data: ${JSON.stringify({ error: { message: classified.message, type: classified.errorType } })}\n\n`));
          streamController.enqueue(encoder.encode('data: [DONE]\n\n'));
          streamController.close();
        } catch { /* already closed */ }
        return;
      }
      if (settled) return;
      settled = true;
      resolve({
        ok: false,
        error: {
          errorType: classified.errorType,
          status: classified.status,
          providerName: 'antigravity',
          actualModel: safeModel,
          message: classified.message,
          responseText: classified.message,
          ...(retryAfterSeconds != null ? { responseHeaders: { 'retry-after': String(retryAfterSeconds) } } : {})
        }
      });
    };

    const timer = setTimeout(() => {
      killChildSafely(child);
      void finishWithError(`Antigravity CLI bridge timed out after ${Math.round(timeoutMs / 1000)}s.`, null);
    }, timeoutMs);
    timer.unref?.();

    const handleLine = (line: string) => {
      const ev = parseAgyStreamJsonEvent(line);
      switch (ev.kind) {
        case 'delta': {
          accumulatedDeltas += ev.text;
          if (liveStreamMode) {
            startLiveStreamIfNeeded();
            const created = Math.floor(Date.now() / 1000);
            const delta: Record<string, unknown> = { content: ev.text };
            if (!sentRoleChunk) {
              delta.role = 'assistant';
              sentRoleChunk = true;
            }
            emitSseFrame({
              id: completionId,
              object: 'chat.completion.chunk',
              created,
              model: safeModel,
              choices: [{ index: 0, delta, finish_reason: null }]
            });
          }
          break;
        }
        case 'usage':
          usage = ev.usage;
          break;
        case 'result':
          finalStatus = ev.status;
          if (ev.response) finalResponseText = ev.response;
          if (ev.error) finalError = ev.error;
          if (ev.usage) usage = ev.usage;
          break;
        default:
          break;
      }
    };

    child.stdout!.on('data', (chunk: Buffer) => {
      stdoutBuffer += chunk.toString('utf8');
      let nl = stdoutBuffer.indexOf('\n');
      while (nl !== -1) {
        const line = stdoutBuffer.slice(0, nl);
        stdoutBuffer = stdoutBuffer.slice(nl + 1);
        handleLine(line);
        nl = stdoutBuffer.indexOf('\n');
      }
    });

    child.stderr!.on('data', (chunk: Buffer) => {
      if (stderrText.length < 8192) {
        stderrText += chunk.toString('utf8');
      }
    });

    child.on('error', (err) => {
      void finishWithError(`Failed to spawn Antigravity CLI: ${err?.message || err}`, null);
    });

    child.on('close', (code) => {
      if (stdoutBuffer.trim()) {
        handleLine(stdoutBuffer);
        stdoutBuffer = '';
      }

      const rawContent = finalResponseText ?? accumulatedDeltas;
      if (finalError || (finalStatus && finalStatus !== 'SUCCESS') || (code !== 0 && !rawContent)) {
        void finishWithError(finalError || stderrText || `Antigravity CLI exited with status ${code}`, code);
        return;
      }

      const finalText = rawContent.trim();
      if (!finalText) {
        void finishWithError(stderrText || 'Antigravity CLI returned an empty response.', code);
        return;
      }

      const finalUsage: CliBridgeUsage = usage ?? {
        prompt_tokens: Math.max(1, Math.ceil(prompt.length / 4)),
        completion_tokens: Math.max(1, Math.ceil(finalText.length / 4)),
        total_tokens: Math.max(1, Math.ceil((prompt.length + finalText.length) / 4))
      };

      cleanup();

      if (streamStarted && streamController) {
        const created = Math.floor(Date.now() / 1000);
        emitSseFrame({
          id: completionId,
          object: 'chat.completion.chunk',
          created,
          model: safeModel,
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
        });
        if (includeUsageInStream) {
          emitSseFrame({
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model: safeModel,
            choices: [],
            usage: finalUsage
          });
        }
        try {
          streamController.enqueue(encoder.encode('data: [DONE]\n\n'));
          streamController.close();
        } catch { /* already closed */ }
        return;
      }

      if (settled) return;
      settled = true;

      const extracted = hasTools
        ? extractCliToolCalls(finalText, allowedToolNames)
        : { toolCalls: [], content: finalText };

      const response = buildOpenAiCompletionResponse({
        completionId,
        model: safeModel,
        content: extracted.content,
        toolCalls: extracted.toolCalls,
        usage: finalUsage,
        stream,
        includeUsageInStream
      });

      resolve({
        ok: true,
        value: {
          providerName: 'antigravity',
          actualModel: safeModel,
          servedModelId: targetModelName,
          requestBody: body,
          response,
          resolvedUpstreamModel: safeModel,
          elapsedMs: Date.now() - requestStartedAt
        }
      });
    });
  });
}

// ---------------------------------------------------------------------------
// 3. Cursor CLI Auto Bridge (`cursor-agent -p ... --model auto`)
// ---------------------------------------------------------------------------

export async function runCursorCliBridge(
  body: any,
  actualModel: string,
  targetModelName: string,
  stream: boolean,
  requestStartedAt: number
): Promise<CliBridgeAttemptResult> {
  const safeModel = sanitizeCliModelSlug(actualModel);
  if (!safeModel) {
    return {
      ok: false,
      error: {
        errorType: 'upstream_model_not_found',
        status: 400,
        providerName: 'cursor',
        actualModel,
        message: `Invalid Cursor CLI model identifier "${sanitizeText(actualModel, 80)}".`
      }
    };
  }

  const binary = resolveCliBinary('cursor');
  if (!binary) {
    return {
      ok: false,
      error: {
        errorType: 'upstream_http_unavailable',
        status: 503,
        providerName: 'cursor',
        actualModel: safeModel,
        message: 'Cursor CLI (`cursor-agent`) was not found on PATH.'
      }
    };
  }

  const { prompt, allowedToolNames, hasTools } = buildCliBridgePrompt(body);
  const timeoutMs = bridgeTimeoutMs();
  const completionId = `cursor-cli-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const includeUsageInStream = Boolean(body?.stream_options?.include_usage);

  let workDir: string | null = null;
  try {
    workDir = createIsolatedWorkDir();
    const { stdout } = await execCliFile(
      binary,
      ['-p', prompt, '--model', safeModel, '--output-format', 'text', '--mode', 'ask', '--trust'],
      {
        cwd: workDir,
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
        env: buildIsolatedCliEnv('cursor')
      }
    );
    const content = stripCliStats(stdout);
    if (!content) {
      return {
        ok: false,
        error: {
          errorType: 'upstream_http',
          status: 502,
          providerName: 'cursor',
          actualModel: safeModel,
          message: 'Cursor CLI auto bridge returned an empty response.'
        }
      };
    }

    const usage: CliBridgeUsage = {
      prompt_tokens: Math.max(1, Math.ceil(prompt.length / 4)),
      completion_tokens: Math.max(1, Math.ceil(content.length / 4)),
      total_tokens: Math.max(1, Math.ceil((prompt.length + content.length) / 4))
    };

    const extracted = hasTools
      ? extractCliToolCalls(content, allowedToolNames)
      : { toolCalls: [], content };

    const response = buildOpenAiCompletionResponse({
      completionId,
      model: safeModel,
      content: extracted.content,
      toolCalls: extracted.toolCalls,
      usage,
      stream,
      includeUsageInStream
    });

    return {
      ok: true,
      value: {
        providerName: 'cursor',
        actualModel: safeModel,
        servedModelId: targetModelName,
        requestBody: body,
        response,
        resolvedUpstreamModel: safeModel,
        elapsedMs: Date.now() - requestStartedAt
      }
    };
  } catch (error: any) {
    const rawMsg = error?.killed
      ? `Cursor CLI auto bridge timed out after ${Math.round(timeoutMs / 1000)}s.`
      : String(error?.stderr || error?.message || error);
    const classified = classifyCliBridgeError('cursor', rawMsg, error?.code);
    return {
      ok: false,
      error: {
        errorType: classified.errorType,
        status: classified.status,
        providerName: 'cursor',
        actualModel: safeModel,
        message: classified.message,
        responseText: classified.message,
        ...(classified.retryAfterSeconds != null ? { responseHeaders: { 'retry-after': String(classified.retryAfterSeconds) } } : {})
      }
    };
  } finally {
    removeIsolatedWorkDir(workDir);
  }
}
