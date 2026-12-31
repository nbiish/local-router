import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { AgentProxyConfig } from './config-persistence';
import {
  agentHarnessEnv,
  CLAUDE_ENV_KEYS,
  isLocalRouterManagedEnvValue,
  OPENAI_ENV_KEYS,
  readShellExport
} from './agent-env-sync';
import {
  isLegacyCodexWrapperFile,
  readCodexHarnessState,
  type CodexHarnessState
} from './agent-codex-config';
import { readClaudeHarnessState, type ClaudeHarnessConfigState } from './agent-claude-config';
import { readHermesHarnessState, type HermesHarnessState } from './agent-hermes-config';
import { readPiHarnessState, type PiHarnessState } from './agent-pi-config';

/**
 * Read-only harness readiness + on-demand round-trip verification for the
 * Agents page.
 *
 * Readiness is free: it only inspects PATH, the managed env file, Codex
 * files, Hermes config/profiles, and `pi` models.json. Verification is an
 * explicit 1-token request through the real fallback chain, so it proves the
 * wire path for the exact shape each harness speaks.
 */

export type AgentHarnessName = 'claude' | 'codex' | 'hermes' | 'pi';

export type HarnessCliInfo = {
  command: string;
  found: boolean;
  path: string | null;
  searched: string[];
};

export type HarnessEnvInfo = {
  applied: boolean;
  /** 'shimmed' when loopback routing env is expected; 'passthrough' when disabled & scrubbed. */
  mode?: 'shimmed' | 'passthrough';
  envScriptPath: string;
  expected: Record<string, string>;
  observed: Record<string, string | null>;
};

export type AgentHarnessStatus = {
  generatedAt: string;
  baseUrl: string;
  claude: {
    cli: HarnessCliInfo;
    interception: { enabled: boolean; routingMode: 'shim' | 'settings' };
    env: HarnessEnvInfo;
    config: ClaudeHarnessConfigState;
    configPath: string;
  };
  codex: {
    cli: HarnessCliInfo;
    interception: { enabled: boolean; model: string; routingMode: 'profile' | 'global' };
    env: HarnessEnvInfo;
    config: CodexHarnessState;
    launchCommand: string;
  };
  hermes: {
    cli: HarnessCliInfo;
    interception: { enabled: boolean; model: string; syncProfiles: boolean; setDefaultModel: boolean };
    config: HermesHarnessState;
    launchCommand: string;
  };
  pi: {
    cli: HarnessCliInfo;
    interception: { enabled: boolean; model: string; setDefaultModel: boolean };
    config: PiHarnessState;
    launchCommand: string;
  };
};

export type HarnessVerifyResult = {
  harness: AgentHarnessName;
  ok: boolean;
  status: number | null;
  latencyMs: number;
  requestedModel: string;
  checkedAt: string;
  detail: string;
  error?: string;
};

const WINDOWS_DEFAULT_EXTS = ['.com', '.exe', '.bat', '.cmd', ''];

function windowsPathExts(): string[] {
  const raw = process.env.PATHEXT || '';
  const exts = raw
    .split(';')
    .map((ext) => ext.trim().toLowerCase())
    .filter(Boolean);
  return exts.length > 0 ? [...exts, ''] : WINDOWS_DEFAULT_EXTS;
}

function repoBinDir(): string {
  // build/agent-harness-status.js → repo root → bin
  return path.resolve(__dirname, '..', 'bin');
}

export function harnessSearchDirs(opts?: { command?: string; extraDirs?: string[] }): string[] {
  const dirs: string[] = [];
  const seen = new Set<string>();
  const push = (dir: string | undefined | null) => {
    if (!dir) return;
    const resolved = path.resolve(dir);
    if (seen.has(resolved.toLowerCase())) return;
    seen.add(resolved.toLowerCase());
    dirs.push(resolved);
  };

  const ownBin = repoBinDir();
  const ownShimDir = path.join(os.homedir(), '.local', 'share', 'local-router', 'bin');
  // WSL appends the Windows PATH by default; a Windows npm launcher under
  // /mnt/c is a shell script bound to the Windows Node, not a usable Linux
  // harness. Install the CLI inside the distro instead.
  const isWsl = process.platform === 'linux' && /microsoft/i.test(os.release());
  const isWindowsMount = (dir: string) => /^\/mnt\/[a-z](\/|$)/i.test(path.resolve(dir));
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    if (isWsl && isWindowsMount(dir)) continue;
    // Resolving our own shim (repo bin or the Unix shim dir) would report a
    // wrapper as if the real harness were installed.
    const resolved = path.resolve(dir).toLowerCase();
    if (resolved === ownBin.toLowerCase() || resolved === ownShimDir.toLowerCase()) continue;
    push(dir);
  }

  // Installer locations that are not always on PATH for non-login shells.
  const home = os.homedir();
  push(path.join(home, '.local', 'bin'));
  if (process.platform === 'win32') {
    if (process.env.LOCALAPPDATA) {
      push(path.join(process.env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin'));
      push(path.join(process.env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'current', 'bin'));
      push(path.join(process.env.LOCALAPPDATA, 'hermes', 'bin'));
    }
    if (process.env.APPDATA) {
      push(path.join(process.env.APPDATA, 'npm'));
    }
  }
  if ((opts?.command || '') === 'codex') {
    push(path.join(home, '.codex', 'bin'));
  }
  for (const extra of opts?.extraDirs || []) push(extra);
  return dirs;
}

/** Our wrapper scripts (and legacy local-router codex wrappers) carry sentinel markers; never report one as the real harness. */
function isLocalRouterShim(candidate: string): boolean {
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile() || stat.size > 8192) return false;
    const text = fs.readFileSync(candidate, 'utf8');
    return (
      text.includes('claude-runner.js') ||
      text.includes('codex-runner.js') ||
      isLegacyCodexWrapperFile(candidate)
    );
  } catch {
    return false;
  }
}

export function findHarnessCli(command: string, opts?: { extraDirs?: string[] }): HarnessCliInfo {
  const dirs = harnessSearchDirs({ command, extraDirs: opts?.extraDirs });
  const isWin = process.platform === 'win32';
  const extensions = isWin ? windowsPathExts() : [''];

  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = path.join(dir, `${command}${ext}`);
      try {
        if (fs.existsSync(candidate) && !fs.statSync(candidate).isDirectory() && !isLocalRouterShim(candidate)) {
          return { command, found: true, path: candidate, searched: dirs };
        }
      } catch {
        // Unreadable PATH entry — keep looking.
      }
    }
  }

  return { command, found: false, path: null, searched: dirs };
}

function harnessEnvInfo(
  homeDir: string | undefined,
  baseUrl: string,
  family: 'claude' | 'codex',
  enabled: boolean
): HarnessEnvInfo {
  const configDir = path.join(homeDir || os.homedir(), '.config', 'local-router');
  const envScriptPath = path.join(configDir, 'env.sh');
  const keys = family === 'claude' ? CLAUDE_ENV_KEYS : OPENAI_ENV_KEYS;
  const expected = enabled
    ? agentHarnessEnv(baseUrl, {
        claudeEnabled: family === 'claude',
        codexEnabled: family === 'codex'
      })
    : {};
  const content = (() => {
    try {
      return fs.existsSync(envScriptPath) ? fs.readFileSync(envScriptPath, 'utf8') : '';
    } catch {
      return '';
    }
  })();
  const observed: Record<string, string | null> = {};
  for (const key of keys) {
    observed[key] = readShellExport(content, key);
  }
  const applied = enabled
    ? Object.entries(expected).every(([key, value]) => observed[key] === value)
    : keys.every((key) => !isLocalRouterManagedEnvValue(key, observed[key]));
  return {
    applied,
    mode: enabled ? 'shimmed' : 'passthrough',
    envScriptPath,
    expected,
    observed
  };
}

export function collectAgentHarnessStatus(
  config: AgentProxyConfig,
  opts?: {
    homeDir?: string;
    claudeConfigDir?: string;
    hermesHome?: string;
    piAgentDir?: string;
    baseUrl?: string;
    cli?: { claude?: HarnessCliInfo; codex?: HarnessCliInfo; hermes?: HarnessCliInfo; pi?: HarnessCliInfo };
  }
): AgentHarnessStatus {
  const homeDir = opts?.homeDir || os.homedir();
  const baseUrl = (opts?.baseUrl || `http://127.0.0.1:${process.env.PORT || '11434'}`).replace(/\/+$/, '');
  const claudeEnabled = Boolean(config.claudeCode?.enabled);
  const claudeRoutingMode = config.claudeCode?.routingMode === 'settings' ? 'settings' : 'shim';
  const codexEnabled = Boolean(config.codex?.enabled);
  const codexRoutingMode = config.codex?.routingMode === 'global' ? 'global' : 'profile';
  const claudeEnv = harnessEnvInfo(homeDir, baseUrl, 'claude', claudeEnabled);
  const codexEnv = harnessEnvInfo(homeDir, baseUrl, 'codex', codexEnabled);
  const claudeDir = opts?.claudeConfigDir || (opts?.homeDir && !process.env.CLAUDE_CONFIG_DIR
    ? path.join(opts.homeDir, '.claude')
    : undefined);
  const codexHome = opts?.homeDir && !process.env.CODEX_HOME
    ? path.join(opts.homeDir, '.codex')
    : undefined;
  const hermesHome = opts?.hermesHome || (opts?.homeDir && !process.env.HERMES_HOME
    ? (process.platform === 'win32'
        ? path.join(opts.homeDir, 'AppData', 'Local', 'hermes')
        : path.join(opts.homeDir, '.hermes'))
    : undefined);
  const piDir = opts?.piAgentDir || (opts?.homeDir && !process.env.PI_CODING_AGENT_DIR
    ? path.join(opts.homeDir, '.pi', 'agent')
    : undefined);
  const hermesCfg = config.hermes || { enabled: false, model: 'local-router/fallback-models', syncProfiles: true, setDefaultModel: false };
  const piCfg = config.pi || { enabled: false, model: 'local-router/fallback-models', setDefaultModel: false };

  return {
    generatedAt: new Date().toISOString(),
    baseUrl,
    claude: {
      cli: opts?.cli?.claude || findHarnessCli('claude'),
      interception: { enabled: claudeEnabled, routingMode: claudeRoutingMode },
      env: claudeEnv,
      config: readClaudeHarnessState({ claudeConfigDir: claudeDir, homeDir, baseUrl }),
      configPath: path.join(homeDir, '.config', 'local-router', 'agent-proxy-config.json')
    },
    codex: {
      cli: opts?.cli?.codex || findHarnessCli('codex'),
      interception: {
        enabled: codexEnabled,
        model: String(config.codex?.model || ''),
        routingMode: codexRoutingMode
      },
      env: codexEnv,
      config: readCodexHarnessState({ codexHome, homeDir }),
      launchCommand: codexRoutingMode === 'global' ? 'codex' : 'codex --profile local-router'
    },
    hermes: {
      cli: opts?.cli?.hermes || findHarnessCli('hermes'),
      interception: {
        enabled: Boolean(hermesCfg.enabled),
        model: String(hermesCfg.model || 'local-router/fallback-models'),
        syncProfiles: hermesCfg.syncProfiles !== false,
        setDefaultModel: Boolean(hermesCfg.setDefaultModel)
      },
      config: readHermesHarnessState({ hermesHome, homeDir, baseUrl }),
      launchCommand: hermesCfg.setDefaultModel ? 'hermes' : 'hermes --provider local-router -m local-router/fallback-models'
    },
    pi: {
      cli: opts?.cli?.pi || findHarnessCli('pi'),
      interception: {
        enabled: Boolean(piCfg.enabled),
        model: String(piCfg.model || 'local-router/fallback-models'),
        setDefaultModel: Boolean(piCfg.setDefaultModel)
      },
      config: readPiHarnessState({ piAgentDir: piDir, homeDir, baseUrl }),
      launchCommand: piCfg.setDefaultModel ? 'pi' : `pi --model ${String(piCfg.model || 'local-router/fallback-models')}`
    }
  };
}

function sanitizeBody(text: string, limit = 400): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

function verifyModelFor(harness: AgentHarnessName, config: AgentProxyConfig): string {
  if (harness === 'codex') {
    const model = String(config.codex?.model || '').trim();
    return model || 'local-router/fallback-models';
  }
  if (harness === 'hermes') {
    const model = String(config.hermes?.model || '').trim();
    return model || 'local-router/fallback-models';
  }
  if (harness === 'pi') {
    const model = String(config.pi?.model || '').trim();
    return model || 'local-router/fallback-models';
  }
  // With interception off there is no slot to exercise, so probe the loopback
  // shim itself rather than passing an Anthropic id to a provider that has no
  // Anthropic credentials.
  if (!config.claudeCode?.enabled) return 'local-router/fallback-models';
  // Claude Code always sends an Anthropic model id; the Haiku slot is the
  // cheapest slot to exercise and is the one agent harnesses use for triage.
  return 'claude-3-5-haiku-20241022';
}

export async function verifyAgentHarness(
  harness: AgentHarnessName,
  config: AgentProxyConfig,
  opts?: { baseUrl?: string; timeoutMs?: number }
): Promise<HarnessVerifyResult> {
  const baseUrl = (opts?.baseUrl || `http://127.0.0.1:${process.env.PORT || '11434'}`).replace(/\/+$/, '');
  const timeoutMs = Math.max(2000, Math.min(opts?.timeoutMs ?? 60_000, 120_000));
  const requestedModel = verifyModelFor(harness, config);
  const startedAt = Date.now();
  const checkedAt = new Date().toISOString();

  const request = harness === 'claude'
    ? {
        path: '/v1/messages',
        headers: { 'x-local-router-client': 'claude' },
        body: {
          model: requestedModel,
          max_tokens: 16,
          messages: [{ role: 'user', content: 'Reply with OK.' }]
        }
      }
    : harness === 'codex'
      ? {
          path: '/v1/responses',
          headers: { 'x-local-router-client': 'codex' },
          body: {
            model: requestedModel,
            input: 'Reply with OK.',
            max_output_tokens: 16,
            stream: false
          }
        }
      : {
          path: '/v1/chat/completions',
          headers: { 'x-local-router-client': harness },
          body: {
            model: requestedModel,
            max_tokens: 16,
            stream: false,
            messages: [{ role: 'user', content: 'Reply with OK.' }]
          }
        };

  try {
    const response = await fetch(`${baseUrl}${request.path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...request.headers },
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const latencyMs = Date.now() - startedAt;
    const text = await response.text().catch(() => '');
    let payload: any = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = null;
    }

    if (!response.ok) {
      return {
        harness,
        ok: false,
        status: response.status,
        latencyMs,
        requestedModel,
        checkedAt,
        detail: `${request.path} returned HTTP ${response.status}`,
        error: sanitizeBody(text || 'empty response')
      };
    }

    const shapeOk = harness === 'claude'
      ? Boolean(payload && payload.type === 'message' && Array.isArray(payload.content))
      : harness === 'codex'
        ? Boolean(payload && payload.object === 'response' && Array.isArray(payload.output))
        : Boolean(payload && Array.isArray(payload.choices) && payload.choices.length > 0);

    const wireName = harness === 'claude'
      ? 'Anthropic Messages'
      : harness === 'codex'
        ? 'OpenAI Responses'
        : 'OpenAI Chat Completions';

    return {
      harness,
      ok: shapeOk,
      status: response.status,
      latencyMs,
      requestedModel,
      checkedAt,
      detail: shapeOk
        ? `${wireName} round-trip OK in ${latencyMs} ms (model ${requestedModel})`
        : `${request.path} answered 200 but the ${wireName} envelope was not recognised`,
      ...(shapeOk ? {} : { error: sanitizeBody(text || 'empty response') })
    };
  } catch (error: any) {
    return {
      harness,
      ok: false,
      status: null,
      latencyMs: Date.now() - startedAt,
      requestedModel,
      checkedAt,
      detail: `${request.path} probe failed`,
      error: error?.name === 'TimeoutError'
        ? `No answer within ${timeoutMs} ms — the fallback chain may be slow or down.`
        : error?.message || String(error)
    };
  }
}
