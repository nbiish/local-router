#!/usr/bin/env node
/**
 * codex-runner.js — transparent `codex` shim for Local Router.
 *
 * When Codex interception is enabled on the Agents page (and not bypassed via
 * LOCAL_ROUTER_NO_SHIM=1 or LOCAL_ROUTER_BYPASS_CODEX=1), run the real Codex
 * CLI through Local Router's loopback Responses endpoint using
 * `requires_openai_auth = false` (no placeholder OPENAI_API_KEY required).
 *
 * Auth/info subcommands (`login`, `logout`, `--version`, `--help`, `completion`,
 * `update`) and explicit operator `--profile` / `--oss` flags pass through
 * unmodified so native ChatGPT / OpenAI login works cleanly.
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

const PASSTHROUGH_SUBCOMMANDS = new Set([
  'login',
  'logout',
  'completion',
  'update',
  'help'
]);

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

function isCodexWrapperScript(candidate) {
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile() || stat.size > 8192) return false;
    const text = fs.readFileSync(candidate, 'utf8');
    return (
      text.includes('codex-runner.js') ||
      text.includes('CODEX_WRAPPER_GUARD') ||
      text.includes('enforces local-router/')
    );
  } catch {
    return false;
  }
}

function shouldPassThroughArgs(rawArgs) {
  if (!Array.isArray(rawArgs) || rawArgs.length === 0) return false;
  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = String(rawArgs[i] || '');
    if (arg === '--help' || arg === '-h' || arg === '--version' || arg === '-V') {
      return true;
    }
    if (arg === '--oss' || arg === '--profile' || arg === '-p' || arg.startsWith('--profile=')) {
      return true;
    }
    if (
      (arg === '-c' || arg === '--config') &&
      typeof rawArgs[i + 1] === 'string' &&
      /^model_provider\s*=/.test(rawArgs[i + 1].trim())
    ) {
      return true;
    }
    if (/^(?:-c|--config)=model_provider=/.test(arg)) {
      return true;
    }
  }
  const firstPositional = rawArgs.find((a) => typeof a === 'string' && a.length > 0 && !a.startsWith('-'));
  if (firstPositional && PASSTHROUGH_SUBCOMMANDS.has(firstPositional.toLowerCase())) {
    return true;
  }
  return false;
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

  const candidates = [
    ...pathDirs.map((dir) => ({ dir, label: dir })),
    ...(isWin && process.env.LOCALAPPDATA
      ? [{ dir: path.join(process.env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin'), label: 'codex-install' }]
      : []),
    { dir: path.join(os.homedir(), '.local', 'npm-global', 'bin'), label: 'npm-global' },
    { dir: path.join(os.homedir(), '.local', 'bin'), label: 'user-bin' }
  ];

  for (const entry of candidates) {
    if (!entry.dir || skip(entry.dir)) continue;
    for (const ext of extensions) {
      const candidate = path.join(entry.dir, `codex${ext}`);
      try {
        if (fs.existsSync(candidate) && !fs.statSync(candidate).isDirectory() && !isCodexWrapperScript(candidate)) {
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
        if (skip(path.dirname(line)) || !fs.existsSync(line) || isCodexWrapperScript(line)) continue;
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
 * the Windows Codex binary, which then happily falls back to api.openai.com.
 * `-c` key/value overrides apply to this one process on every platform, need no
 * file, and leave an operator's config.toml untouched. Setting
 * `requires_openai_auth=false` avoids needing any placeholder OPENAI_API_KEY.
 */
function withManagedProvider(args, opts) {
  const overrides = [
    ['model_providers.local-router.name', '"Local Router"'],
    ['model_providers.local-router.base_url', JSON.stringify(opts.baseUrl)],
    ['model_providers.local-router.wire_api', '"responses"'],
    ['model_providers.local-router.requires_openai_auth', 'false'],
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
  const argPassthrough = shouldPassThroughArgs(rawArgs);
  const interceptionEnabled = !bypassed && !argPassthrough && Boolean(config && config.codex && config.codex.enabled);

  if (interceptionEnabled) {
    const port = env.PORT || '11434';
    const baseUrl = (env.LOCAL_ROUTER_BASE_URL || `http://127.0.0.1:${port}`).replace(/\/+$/, '');
    const v1Url = baseUrl.endsWith('/v1') ? baseUrl : `${baseUrl}/v1`;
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
  shouldPassThroughArgs,
  isCodexWrapperScript,
  isLoopbackRouterUrl,
  isPlaceholderKey
};
