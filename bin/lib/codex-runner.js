#!/usr/bin/env node
/**
 * codex-runner.js — transparent `codex` shim for Local Router.
 *
 * When Codex interception is enabled on the Agents page (and not bypassed via
 * LOCAL_ROUTER_NO_SHIM=1 or LOCAL_ROUTER_BYPASS_CODEX=1), run the real Codex
 * CLI through the managed `local-router` profile so it talks to the loopback
 * Responses shim.
 *
 * When interception is OFF (e.g. operator uses a ChatGPT / Codex subscription
 * or direct OpenAI key), actively scrub any stale inherited Local Router
 * loopback URL / placeholder key (`OPENAI_BASE_URL`, `OPENAI_API_BASE`,
 * `OPENAI_API_KEY="local-router"`) before launching the real binary — never
 * touching an operator's real `OPENAI_API_KEY` or custom non-loopback endpoint.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const { spawnCli } = require('./cli-spawn');

function isLoopbackRouterUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && host !== '[::1]') {
      return false;
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return cleanPath === '' || cleanPath === '/v1';
  } catch {
    return false;
  }
}

function isPlaceholderKey(value) {
  if (typeof value !== 'string') return false;
  const lower = value.trim().toLowerCase();
  return lower === 'local-router' || lower === 'local-router-localhost-no-auth';
}

function loadAgentProxyConfig(homeOverride) {
  try {
    const configPath = path.join(homeOverride || os.homedir(), '.config', 'local-router', 'agent-proxy-config.json');
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, 'utf8'));
    }
  } catch {
    // A corrupt config must not break the CLI: fall back to passthrough.
  }
  return null;
}

function findRealCodex() {
  const currentBinDir = path.resolve(__dirname, '..');
  const isWin = process.platform === 'win32';
  const pathSeparator = isWin ? ';' : ':';
  const pathDirs = (process.env.PATH || '').split(pathSeparator).filter(Boolean);
  const extensions = isWin ? ['.exe', '.cmd', '.bat', ''] : [''];
  const skip = (dir) => path.resolve(dir).toLowerCase() === currentBinDir.toLowerCase();
  // A second Local Router install on PATH ships the same shim; re-executing it
  // would ping-pong between the two instead of starting Codex.
  const isShim = (candidate) => {
    try {
      if (fs.statSync(candidate).size > 4096) return false;
      return fs.readFileSync(candidate, 'utf8').includes('codex-runner.js');
    } catch {
      return false;
    }
  };

  const candidates = [
    ...pathDirs.map((dir) => ({ dir, label: dir })),
    ...(isWin && process.env.LOCALAPPDATA
      ? [{ dir: path.join(process.env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin'), label: 'codex-install' }]
      : []),
    { dir: path.join(os.homedir(), '.local', 'bin'), label: 'user-bin' }
  ];

  for (const entry of candidates) {
    if (!entry.dir || skip(entry.dir)) continue;
    for (const ext of extensions) {
      const candidate = path.join(entry.dir, `codex${ext}`);
      try {
        if (fs.existsSync(candidate) && !fs.statSync(candidate).isDirectory() && !isShim(candidate)) {
          return candidate;
        }
      } catch {}
    }
  }

  if (isWin) {
    try {
      const output = execFileSync('where.exe', ['codex'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      });
      for (const line of output.split(/\r?\n/).map((value) => value.trim()).filter(Boolean)) {
        if (skip(path.dirname(line)) || !fs.existsSync(line) || isShim(line)) continue;
        return line;
      }
    } catch {}
  }

  return null;
}

/**
 * Inject the managed provider through `-c` overrides.
 *
 * Codex reads `~/.codex/config.toml` from its own CODEX_HOME, and that home is
 * per-platform: a profile written by the router running in WSL is invisible to
 * the Windows Codex binary, which then happily falls back to api.openai.com and
 * 401s on the placeholder key. `-c` key/value overrides apply to this one
 * process on every platform, need no file, and leave an operator's config.toml
 * untouched. Values are TOML, so strings stay quoted.
 */
function withManagedProvider(args, opts) {
  const overrides = [
    ['model_providers.local-router.name', '"Local Router"'],
    ['model_providers.local-router.base_url', JSON.stringify(opts.baseUrl)],
    ['model_providers.local-router.wire_api', '"responses"'],
    ['model_providers.local-router.env_key', '"OPENAI_API_KEY"'],
    ['model_provider', '"local-router"']
  ];
  if (opts.model) overrides.push(['model', JSON.stringify(opts.model)]);
  const injected = overrides.flatMap(([key, value]) => ['-c', `${key}=${value}`]);
  return [...injected, ...args];
}

/**
 * Compute child argv + environment for invoking the real `codex` binary.
 * Exported for unit testing.
 */
function prepareCodexExecution(rawArgs, config, baseEnv) {
  const env = { ...baseEnv };
  const bypassed = env.LOCAL_ROUTER_NO_SHIM === '1' || env.LOCAL_ROUTER_BYPASS_CODEX === '1';
  const interceptionEnabled = !bypassed && Boolean(config && config.codex && config.codex.enabled);

  if (interceptionEnabled) {
    const port = env.PORT || '11434';
    const baseUrl = (env.LOCAL_ROUTER_BASE_URL || `http://127.0.0.1:${port}`).replace(/\/+$/, '');
    const v1Url = baseUrl.endsWith('/v1') ? baseUrl : `${baseUrl}/v1`;
    if (!env.OPENAI_API_KEY) {
      env.OPENAI_API_KEY = 'local-router';
    }
    return {
      interceptionEnabled: true,
      args: withManagedProvider(rawArgs, {
        model: String(config.codex.model || '').trim(),
        baseUrl: v1Url
      }),
      env
    };
  }

  // Passthrough mode: scrub only Local Router's own loopback / placeholder
  // exports so already-open shells immediately talk to native OpenAI/ChatGPT.
  if (isLoopbackRouterUrl(env.OPENAI_BASE_URL)) delete env.OPENAI_BASE_URL;
  if (isLoopbackRouterUrl(env.OPENAI_API_BASE)) delete env.OPENAI_API_BASE;
  if (isPlaceholderKey(env.OPENAI_API_KEY)) delete env.OPENAI_API_KEY;

  return {
    interceptionEnabled: false,
    args: [...rawArgs],
    env
  };
}

if (require.main === module) {
  const config = loadAgentProxyConfig();
  const prepared = prepareCodexExecution(process.argv.slice(2), config, process.env);

  const realCodex = findRealCodex();

  if (!realCodex) {
    console.error("[local-router] Codex CLI ('codex') was not found on your system PATH.");
    console.error('[local-router] Install Codex CLI via one of:');
    console.error('    npm install -g @openai/codex');
    console.error('    irm https://chatgpt.com/codex/install.ps1 | iex   (Windows)');
    process.exit(1);
  }

  const result = spawnCli(realCodex, prepared.args, { env: prepared.env });

  if (result.error) {
    console.error('[local-router] Error executing Codex CLI:', result.error.message);
    process.exit(1);
  }

  process.exit(result.status !== null ? result.status : 0);
}

module.exports = {
  prepareCodexExecution,
  withManagedProvider,
  isLoopbackRouterUrl,
  isPlaceholderKey
};
