#!/usr/bin/env node
/**
 * claude-runner.js — transparent `claude` shim for Local Router.
 *
 * When Claude Code interception is enabled (and not bypassed via
 * LOCAL_ROUTER_NO_SHIM=1 or LOCAL_ROUTER_BYPASS_CLAUDE=1), routes `claude`
 * through Local Router on loopback.
 *
 * When interception is OFF (e.g. operator uses a Claude Pro / Max subscription
 * or direct Anthropic API key), actively scrubs any stale inherited Local
 * Router loopback URL / placeholder token before launching the real binary —
 * preserving any operator-owned real key or custom non-loopback endpoint.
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

function findRealClaude() {
  const currentBinDir = path.resolve(__dirname, '..');
  const isWin = process.platform === 'win32';
  const pathSeparator = isWin ? ';' : ':';
  const pathDirs = (process.env.PATH || '').split(pathSeparator).filter(Boolean);

  const extensions = isWin ? ['.exe', '.cmd', '.bat', ''] : [''];
  // A second Local Router install on PATH ships the same shim; re-executing it
  // would ping-pong between the two instead of starting Claude Code.
  const isShim = (candidate) => {
    try {
      if (fs.statSync(candidate).size > 4096) return false;
      return fs.readFileSync(candidate, 'utf8').includes('claude-runner.js');
    } catch {
      return false;
    }
  };

  for (const dir of pathDirs) {
    const resolvedDir = path.resolve(dir);
    // Skip local-router's own bin directory to prevent recursion
    if (resolvedDir.toLowerCase() === currentBinDir.toLowerCase()) {
      continue;
    }

    for (const ext of extensions) {
      const candidate = path.join(dir, `claude${ext}`);
      try {
        if (fs.existsSync(candidate) && !fs.statSync(candidate).isDirectory() && !isShim(candidate)) {
          return candidate;
        }
      } catch {}
    }
  }

  // Fallback check on Windows using where.exe
  if (isWin) {
    try {
      const output = execFileSync('where.exe', ['claude'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      const lines = output.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      for (const line of lines) {
        if (!line.toLowerCase().includes(currentBinDir.toLowerCase()) && fs.existsSync(line) && !isShim(line)) {
          return line;
        }
      }
    } catch {}
  }

  return null;
}

function loadAgentProxyConfig(homeOverride) {
  try {
    const configPath = path.join(homeOverride || os.homedir(), '.config', 'local-router', 'agent-proxy-config.json');
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, 'utf8'));
    }
  } catch {}
  return null;
}

/**
 * Compute child argv + environment for invoking the real `claude` binary.
 * Exported for unit testing.
 */
function prepareClaudeExecution(rawArgs, config, baseEnv) {
  const env = { ...baseEnv };
  const bypassed = env.LOCAL_ROUTER_NO_SHIM === '1' || env.LOCAL_ROUTER_BYPASS_CLAUDE === '1';
  const isProxyEnabled = !bypassed && Boolean(config && config.claudeCode && config.claudeCode.enabled);

  if (isProxyEnabled) {
    // Follow the configured port instead of assuming the default one: a router on
    // a custom PORT is still the same gateway, and a hardcoded 11434 would send
    // the session to whatever else happens to listen there.
    const baseUrl = (env.LOCAL_ROUTER_BASE_URL || `http://127.0.0.1:${env.PORT || '11434'}`).replace(/\/+$/, '');
    env.ANTHROPIC_BASE_URL = baseUrl;
    if (!env.ANTHROPIC_API_KEY) {
      env.ANTHROPIC_API_KEY = 'local-router';
    }
    if (!env.ANTHROPIC_AUTH_TOKEN) {
      env.ANTHROPIC_AUTH_TOKEN = 'local-router';
    }
    // Auto mode asks the API to run its action classifier server-side and passes
    // the verdict back in `safeguard_results`. Local Router is not the Anthropic
    // API: declaring CLAUDE_CODE_AUTO_MODE_SERVER=0 keeps auto mode working
    // without billing extra classifier requests. Set here rather than system-wide
    // so a direct Anthropic connection keeps the checks.
    if (!env.CLAUDE_CODE_AUTO_MODE_SERVER) {
      env.CLAUDE_CODE_AUTO_MODE_SERVER = '0';
    }
    return {
      interceptionEnabled: true,
      args: [...rawArgs],
      env
    };
  }

  // Passthrough mode: scrub only Local Router's own loopback / placeholder
  // exports so already-open shells immediately talk to native Anthropic/Claude.
  if (isLoopbackRouterUrl(env.ANTHROPIC_BASE_URL)) delete env.ANTHROPIC_BASE_URL;
  if (isLoopbackRouterUrl(env.ANTHROPIC_API_URL)) delete env.ANTHROPIC_API_URL;
  if (isPlaceholderKey(env.ANTHROPIC_API_KEY)) delete env.ANTHROPIC_API_KEY;
  if (isPlaceholderKey(env.ANTHROPIC_AUTH_TOKEN)) delete env.ANTHROPIC_AUTH_TOKEN;
  if (env.CLAUDE_CODE_AUTO_MODE_SERVER === '0') delete env.CLAUDE_CODE_AUTO_MODE_SERVER;

  return {
    interceptionEnabled: false,
    args: [...rawArgs],
    env
  };
}

if (require.main === module) {
  const config = loadAgentProxyConfig();
  const prepared = prepareClaudeExecution(process.argv.slice(2), config, process.env);

  const realClaude = findRealClaude();

  if (!realClaude) {
    console.error('[local-router] Claude Code CLI (\'claude\') was not found on your system PATH.');
    console.error('[local-router] Install Anthropic Claude Code via:');
    console.error('    npm install -g @anthropic-ai/claude-code');
    process.exit(1);
  }

  const result = spawnCli(realClaude, prepared.args, { env: prepared.env });

  if (result.error) {
    console.error('[local-router] Error executing Claude Code:', result.error.message);
    process.exit(1);
  }

  process.exit(result.status !== null ? result.status : 0);
}

module.exports = {
  prepareClaudeExecution,
  isLoopbackRouterUrl,
  isPlaceholderKey
};
