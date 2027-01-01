#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { checkGuiUpdateStatus, updateDesktopGui } = require('./lib/gui-updater');
// The rotation routine lives with the server so both processes share one
// definition of "how big is too big". The launcher runs from source or from a
// build; resolve whichever exists.
let rotateLogIfNeeded = () => 0;
for (const candidate of ['../build/log-rotation.js', '../src/log-rotation.ts']) {
  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    rotateLogIfNeeded = require(candidate).rotateLogIfNeeded;
    break;
  } catch {
    // Try the next location; a missing helper must not break the CLI.
  }
}
const IS_WIN = process.platform === 'win32';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 11434;
const CONFIG_DIR = path.join(os.homedir(), '.config', 'local-router');
const LEGACY_CONFIG_DIR = path.join(os.homedir(), '.config', 'fvs-code');
const STATE_PATH = path.join(CONFIG_DIR, 'proxy-state.json');
const LEGACY_STATE_PATH = path.join(LEGACY_CONFIG_DIR, 'proxy-state.json');
const ROUTING_STATE_PATH = path.join(CONFIG_DIR, 'tool-routing.json');
const LEGACY_ROUTING_STATE_PATH = path.join(LEGACY_CONFIG_DIR, 'tool-routing.json');
const SHIM_DIR = path.join(os.homedir(), '.local', 'bin');
const OLLAMA_SHIM_PATH = path.join(SHIM_DIR, 'ollama');
const OLLAMA_BACKEND_PORT = 11435;
const SHIM_MARKER = '# local-router ollama shim';
const LEGACY_SHIM_MARKER = '# fvs-code ollama shim';
const SERVICE_SHIM_MARKER = '# local-router service shim';
const LLAMA_SERVER_SHIM_PATH = path.join(SHIM_DIR, 'llama-server');
const UNSLOTH_SHIM_PATH = path.join(SHIM_DIR, 'unsloth');

// Drop-in service shims installed by `route set`. Any invocation that starts a
// service first ensures Local Router is running, then hands off to the real
// binary; other invocations pass straight through to the real binary (which
// then talks to Local Router on the standard port when one is running).
// - ollama keeps its dedicated renderer: the SHIM_MARKER line in that file is
//   what src/ollama-backend.ts resolveRealOllamaBinary() looks for when it
//   needs to skip the shim and locate the real ollama install.
// Service shims (2026-09-20): the OLLAMA application/CLI is the only binary
// local-router shims — `ollama serve` starts real ollama on 11435 as the
// router's backend, other invocations proxy through the router. llama-server
// and unsloth are NEVER shimmed or started: they are detected at their own
// default endpoints (8080 / 8888) and their models are listed only while
// those endpoints answer.
const SERVICE_TARGETS = [
  {
    command: 'ollama',
    shimPath: OLLAMA_SHIM_PATH
  }
];

// Stale drop-in shims from earlier releases (llama-server, unsloth) are
// removed by route set/unset when they carry our marker.
const LEGACY_SERVICE_SHIM_PATHS = [LLAMA_SERVER_SHIM_PATH, UNSLOTH_SHIM_PATH];

function usage() {
  console.log([
    'Local Router CLI',
    '',
    'Usage:',
    '  local-router start [--port 11434] [--host 127.0.0.1] [--foreground] [--config <file>]',
    '  local-router ensure [--port 11434] [--host 127.0.0.1] [--no-evict]',
    '  local-router stop [--port 11434] [--host 127.0.0.1]',
    '  local-router status [--port 11434] [--host 127.0.0.1]',
    '  local-router route set',
    '  local-router route custom <localhost:port>',
    '  local-router route unset',
    '  local-router route status',
    '  local-router check-update [--port 11434] [--host 127.0.0.1]',
    '  local-router update [--no-gui | --gui-only] [--force-gui]',
    '  local-router account <status|pair|refresh|unpair> [options]',
    '  local-router bridge-key [options]',
    '  local-router bridge <status|start|stop> [options]',
    '  local-router secrets <status|list|set|del|verify|keygen> [options]',
    '  local-router traces [--limit N] [--export] [--full --confirm-plaintext] [--json]',
    '',
    'Behavior:',
    '  - start: launches proxy only when nothing else is listening on the target port.',
    '    --config <file>: apply a declarative routes/curation config at boot (chains are otherwise',
    '    empty by default — author them in /config/fallback, or export them from that page).',
    '    Same as LOCAL_ROUTER_ROUTES_CONFIG=<file>. Template: config/routes.example.json.',
    '  - ensure: idempotent contract enforcement — if a foreign ollama server holds the port,',
    '    its process tree is stopped (supervisor first, so Ollama.app does not respawn it) and',
    '    Local Router is started in its place. The router NEVER starts ollama or any other',
    '    backend; real ollama on 11435 is operator-managed and detected while it runs.',
    '  - route set: installs the ollama drop-in shim in ~/.local/bin so `ollama serve` starts',
    '    real ollama on 11435 (the router backend) and the CLI proxies through the router.',
    '  - route custom: ollama shim only, but `ollama serve` starts Local Router on a custom localhost port.',
    '  - route unset: removes all Local Router service shims.',
    '  - update: updates Local Router (pulls/rebuilds/restarts server) AND updates any installed',
    '    desktop GUI app from the minisign-verified release manifest (--no-gui skips GUI;',
    '    --gui-only updates or installs only the GUI; --force-gui reinstalls even if current).',
    '',
    'Compatibility:',
    '  - fvs-code remains available as a deprecated CLI alias for this release.',
    ''
  ].join('\n'));
}

function ensureConfigDir() {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
}

function openPrivateLogFd(filePath) {
  const fd = fs.openSync(filePath, 'a', 0o600);
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // Best-effort permission tightening.
    }
  }
  return fd;
}

function tightenPrivateLogFile(filePath) {
  if (process.platform === 'win32') return;
  try {
    if (!fs.existsSync(filePath)) {
      const fd = fs.openSync(filePath, 'a', 0o600);
      fs.closeSync(fd);
    }
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Best-effort permission tightening.
  }
}

function parseOptions(args) {
  const options = {
    port: DEFAULT_PORT,
    host: DEFAULT_HOST,
    foreground: false,
    config: '',
    args: []
  };
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === '--port') {
      options.port = Number.parseInt(args[i + 1] || '', 10);
      i += 1;
      continue;
    }
    if (token === '--host') {
      options.host = String(args[i + 1] || '').trim() || DEFAULT_HOST;
      i += 1;
      continue;
    }
    if (token === '--config' || token.startsWith('--config=')) {
      options.config = token === '--config' ? String(args[i + 1] || '').trim() : token.slice('--config='.length).trim();
      if (token === '--config') i += 1;
      if (!options.config) throw new Error('--config requires a file path.');
      continue;
    }
    if (token === '--foreground') {
      options.foreground = true;
      continue;
    }
    if (token === '--run') {
      // `supervise --run` is the long-lived loop the launchd job invokes; it is
      // not a general flag, so it is only meaningful for that command.
      options.run = true;
      continue;
    }
    if (token === '--json') {
      options.json = true;
      continue;
    }
    if (token === '--ps1' || token === '--pwsh') {
      options.pwsh = true;
      continue;
    }
    if (token === '--cmd') {
      options.cmd = true;
      continue;
    }
    if (token === '--no-evict') {
      options.noEvict = true;
      continue;
    }
    if (token === '--no-gui') {
      options.noGui = true;
      continue;
    }
    if (token === '--gui-only') {
      options.guiOnly = true;
      continue;
    }
    if (token === '--force-gui') {
      options.forceGui = true;
      continue;
    }
    if (token === '--export') {
      options.export = true;
      continue;
    }
    if (token === '--full') {
      options.full = true;
      continue;
    }
    if (token === '--confirm-plaintext') {
      options.confirmPlaintext = true;
      continue;
    }
    if (token === '--limit') {
      options.limit = Number.parseInt(args[i + 1] || '', 10);
      i += 1;
      continue;
    }
    if (!token.startsWith('-')) {
      options.args.push(token);
      continue;
    }
    throw new Error(`Unknown option: ${token}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new Error(`Invalid port: ${options.port}`);
  }
  if (options.config) {
    options.config = path.resolve(options.config);
    if (!fs.existsSync(options.config)) {
      throw new Error(`Config file not found: ${options.config}`);
    }
  }
  return options;
}

async function fetchWithTimeout(url, timeoutMs = 1200, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function probeServer(host, port) {
  const baseUrl = `http://${host}:${port}`;
  const health = await fetchWithTimeout(`${baseUrl}/api/health`);
  if (health && health.ok) {
    try {
      const payload = await health.json();
      if (payload && (payload.app === 'local-router' || (payload.limits && payload.state && payload.state.configDir))) {
        return { running: true, kind: 'local-router', baseUrl, appVersion: payload.appVersion || null };
      }
    } catch { /* fall through */ }
  }

  const providerConfigs = await fetchWithTimeout(`${baseUrl}/api/provider-configs`);
  if (providerConfigs && providerConfigs.ok) {
    return { running: true, kind: 'local-router', baseUrl };
  }

  const version = await fetchWithTimeout(`${baseUrl}/api/version`);
  if (version && version.ok) {
    let payload = '';
    try {
      payload = await version.text();
    } catch {
      payload = '';
    }
    return { running: true, kind: 'ollama-compatible', baseUrl, versionPayload: payload };
  }

  const root = await fetchWithTimeout(`${baseUrl}/`);
  if (root) {
    return { running: true, kind: 'unknown', baseUrl };
  }

  return { running: false, kind: 'none', baseUrl };
}

function resolveServerEntry() {
  const projectRoot = path.resolve(__dirname, '..');
  const buildEntry = path.join(projectRoot, 'build', 'index.js');
  const sourceEntry = path.join(projectRoot, 'src', 'index.ts');

  if (fs.existsSync(buildEntry)) {
    return {
      command: process.execPath,
      args: [buildEntry],
      source: 'build'
    };
  }
  if (fs.existsSync(sourceEntry)) {
    return {
      command: process.execPath,
      args: ['-r', 'ts-node/register', sourceEntry],
      source: 'ts-node'
    };
  }

  throw new Error('Could not find build/index.js or src/index.ts for proxy start.');
}

function readStateFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Find all PIDs with an IPv4/IPv6 socket listening on `port`.
 * Returns an array of unique integer PIDs (may be empty).
 */
function addressMatchesExactPort(addr, port) {
  const text = String(addr || '').trim();
  const idx = text.lastIndexOf(':');
  if (idx === -1) return false;
  return text.slice(idx + 1) === String(port);
}

function commandLineLooksLikeLocalRouterServer(commandLine) {
  const line = String(commandLine || '').trim().toLowerCase();
  if (!line) return false;
  if (line.includes('local-router.exe') || line.includes('ollama') || line.includes('cloudflared')) {
    return false;
  }
  const normalized = line.replace(/\\/g, '/');
  if (normalized.includes('local-router-server.cjs')) return true;
  return normalized.includes('local-router')
    && (normalized.includes('/build/index.js')
      || normalized.includes('/src/index.ts')
      || normalized.includes('/bin/local-router.js'));
}

function findPidsOnPort(port) {
  if (IS_WIN) {
    // Windows: `netstat -ano` (no `-p tcp` filter so both IPv4 and IPv6
    // `[::1]:PORT` listeners are included). Match exact port after last `:`.
    const pids = [];
    const result = spawnSync('netstat', ['-ano'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    if (result.stdout) {
      for (const line of result.stdout.split(/\r?\n/)) {
        const cols = line.trim().split(/\s+/);
        if (cols.length < 5) continue;
        if (!/^tcp$/i.test(cols[0])) continue;
        if (!/^listening$/i.test(cols[3])) continue;
        if (!addressMatchesExactPort(cols[1], port)) continue;
        const pid = Number.parseInt(cols[cols.length - 1], 10);
        if (Number.isInteger(pid) && pid > 1) pids.push(pid);
      }
    }
    if (pids.length > 0) return [...new Set(pids)];

    // Fallback when `netstat` is slow or unavailable: PowerShell Get-NetTCPConnection.
    const ps = spawnSync(
      'powershell',
      ['-NoProfile', '-Command',
        `(Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique) -join ','`],
      { encoding: 'utf8', timeout: 5000, windowsHide: true }
    );
    if (ps.stdout) {
      for (const tok of ps.stdout.split(/[,\s]+/)) {
        const pid = Number.parseInt(tok.trim(), 10);
        if (Number.isInteger(pid) && pid > 1) pids.push(pid);
      }
    }
    return [...new Set(pids)];
  }
  try {
    const result = spawnSync(
      'lsof',
      ['-i', `:${port}`, '-P', '-n', '-sTCP:LISTEN', '-F', 'p'],
      { encoding: 'utf8', timeout: 3000 }
    );
    if (!result.stdout) return [];
    const pids = [];
    for (const line of result.stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.startsWith('p')) {
        const pid = Number.parseInt(trimmed.slice(1), 10);
        if (Number.isInteger(pid) && pid > 1) pids.push(pid);
      }
    }
    return [...new Set(pids)];
  } catch {
    return [];
  }
}

function findVerifiedLocalRouterPidsOnPort(port) {
  const verified = [];
  for (const pid of findPidsOnPort(port)) {
    if (pid === process.pid) continue;
    const cmdline = processCommandForPid(pid);
    if (commandLineLooksLikeLocalRouterServer(cmdline)) {
      verified.push(pid);
    }
  }
  return verified;
}

/**
 * Send SIGTERM to a process group (negative pid) so child processes
 * spawned by `tsx watch` or `npm exec` are also terminated.
 * Falls back to killing just the pid if the group kill fails.
 */
function killProcessTree(pid, force) {
  if (IS_WIN) {
    // Windows has no process groups; `taskkill /T` walks the child tree, `/F` force-terminates.
    const args = ['/PID', String(pid), '/T'];
    if (force) args.push('/F');
    spawnSync('taskkill', args, { encoding: 'utf8', timeout: 3000, windowsHide: true });
    return;
  }
  const signal = force ? 'SIGKILL' : 'SIGTERM';
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      // process already gone
    }
  }
}

function writeStateFile(filePath, value) {
  ensureConfigDir();
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function waitForLocalRouterReady(host, port, attempts = 120, intervalMs = 250, isAborted = null) {
  for (let i = 0; i < attempts; i += 1) {
    const state = await probeServer(host, port);
    if (state.running && state.kind === 'local-router') {
      return true;
    }
    // A crashed child (e.g. port stolen at bind time) must fail fast instead
    // of burning the whole readiness window.
    if (isAborted && isAborted()) {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return false;
}

async function cmdStart(options) {
  const current = await probeServer(options.host, options.port);
  if (current.running) {
    if (current.kind === 'local-router') {
      const pids = findPidsOnPort(options.port);
      const pidStr = pids.length > 0 ? ` (PID: ${pids.join(', ')})` : '';
      console.log(`\n✓ Local Router is already running at ${current.baseUrl}${pidStr}\n`);
      console.log('  Connections:');
      console.log(`    ► HTTP    ${current.baseUrl}   (drop-in Ollama & OpenAI compatible)`);
      console.log('');
      console.log('  Web Dashboard & Management:');
      console.log(`    ► Open Dashboard:   ${current.baseUrl}/config`);
      console.log(`    ► Manage Providers: ${current.baseUrl}/config/providers`);
      console.log(`    ► Fallback Routes:  ${current.baseUrl}/config/fallback`);
      console.log('');
      console.log('  Universal API Endpoints (Ollama & OpenAI Compatible):');
      console.log(`    ► Ollama Tags API:  ${current.baseUrl}/api/tags`);
      console.log(`    ► OpenAI V1 Models: ${current.baseUrl}/v1/models`);
      console.log(`    ► Completions API:  ${current.baseUrl}/v1/chat/completions`);
      console.log('');
      console.log('  CLI Commands:');
      console.log('    ► List Models:      local-router list  (or ollama list)');
      console.log('    ► Stop Server:      local-router stop');
      console.log('    ► View Status:      local-router status');
      console.log('');
      return 0;
    }
    console.error(`Port ${options.port} already in use by ${current.kind}.`);
    console.error('Not starting Local Router to avoid overriding another server.');
    return 1;
  }

  const entry = resolveServerEntry();
  const env = {
    ...process.env,
    PORT: String(options.port)
  };
  if (options.config) {
    env.LOCAL_ROUTER_ROUTES_CONFIG = options.config;
  }

  if (options.foreground) {
    const child = spawn(entry.command, entry.args, {
      cwd: path.resolve(__dirname, '..'),
      env,
      stdio: 'inherit'
    });
    child.on('exit', (code) => process.exit(code ?? 0));
    return 0;
  }

  ensureConfigDir();
  const logPath = path.join(CONFIG_DIR, `proxy-${options.port}.log`);
  // Rotate before opening the append fd. The supervisor binds stdout/stderr to
  // this exact path, so a rename here would leave launchd writing to an unlinked
  // inode; rotateLogIfNeeded copies then truncates in place for that reason.
  try {
    rotateLogIfNeeded(logPath);
    rotateLogIfNeeded(path.join(CONFIG_DIR, 'launchd.log'));
    rotateLogIfNeeded(path.join(CONFIG_DIR, 'launchd.err'));
    rotateLogIfNeeded(path.join(CONFIG_DIR, 'ollama-backend-11435.log'));
  } catch {
    // A log that cannot be rotated must not stop the router from starting.
  }
  tightenPrivateLogFile(path.join(CONFIG_DIR, 'launchd.log'));
  tightenPrivateLogFile(path.join(CONFIG_DIR, 'launchd.err'));
  const logFd = openPrivateLogFd(logPath);

  const child = spawn(entry.command, entry.args, {
    cwd: path.resolve(__dirname, '..'),
    env,
    detached: true,
    stdio: ['ignore', logFd, logFd]
  });
  child.unref();

  // Cold boots (registry seeding, OAuth host detection) can legitimately take
  // ~30s; the isAborted hook keeps genuine crash failures fast.
  const started = await waitForLocalRouterReady(
    options.host,
    options.port,
    120,
    250,
    () => child.exitCode !== null || child.signalCode !== null
  );
  if (!started) {
    try {
      process.kill(child.pid, 'SIGTERM');
    } catch {
      // Best-effort cleanup.
    }
    console.error(`Local Router failed to start on ${options.host}:${options.port}`);
    console.error(`Check logs: ${logPath}`);
    return 1;
  }

  writeStateFile(STATE_PATH, {
    pid: child.pid,
    host: options.host,
    port: options.port,
    startedAt: new Date().toISOString(),
    logPath,
    entrySource: entry.source
  });
  console.log(`Local Router started at http://${options.host}:${options.port}`);
  console.log(`PID: ${child.pid}`);
  console.log(`Log: ${logPath}`);
  console.log('');
  console.log('  Connections:');
  console.log(`    ► HTTP    http://${options.host}:${options.port}   (drop-in Ollama & OpenAI compatible)`);
  return 0;
}

async function cmdStatus(options) {
  const state = await probeServer(options.host, options.port);
  const localState = readStateFile(STATE_PATH) || readStateFile(LEGACY_STATE_PATH);

  if (!state.running) {
    console.log(`No server detected on http://${options.host}:${options.port}`);
  } else {
    console.log(`Server detected on http://${options.host}:${options.port}`);
    console.log(`Type: ${state.kind}`);
  }

  if (localState && localState.port === options.port) {
    console.log(`State file PID: ${localState.pid}`);
    if (localState.logPath) {
      console.log(`Log: ${localState.logPath}`);
    }
  } else {
    console.log('No matching Local Router state file for this port.');
  }

  const route = routeStatusSummary();
  const enabledServices = route.services
    .filter((service) => service.enabled)
    .map((service) => service.command);
  console.log(`Route shims: ${enabledServices.length > 0 ? enabledServices.join(', ') : 'none'}`);
  return 0;
}

async function cmdStop(options) {
  const localState = readStateFile(STATE_PATH) || readStateFile(LEGACY_STATE_PATH);

  // Phase 1: try recorded PID only after verifying it is still a Local Router
  // server (prevents killing an unrelated process if the OS recycled a stale PID).
  if (localState && Number.isInteger(localState.pid) && localState.pid > 1 && localState.pid !== process.pid) {
    const stateCmd = processCommandForPid(localState.pid);
    if (commandLineLooksLikeLocalRouterServer(stateCmd)) {
      killProcessTree(localState.pid);
    }
  }

  // Phase 2: wait briefly, then fall back to lsof-based port discovery
  for (let i = 0; i < 25; i += 1) {
    const current = await probeServer(options.host, options.port);
    if (!current.running || current.kind !== 'local-router') {
      try { fs.unlinkSync(STATE_PATH); } catch { /* noop */ }
      try { fs.unlinkSync(LEGACY_STATE_PATH); } catch { /* noop */ }
      console.log(`Local Router stopped on ${options.host}:${options.port}`);
      return 0;
    }

    // After 5 failed probes, discover verified Local Router PIDs on the port and kill them
    if (i === 5) {
      const pids = findVerifiedLocalRouterPidsOnPort(options.port);
      for (const pid of pids) {
        killProcessTree(pid);
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  // Final attempt: discover verified Local Router port PIDs and force-kill their process trees
  const finalPids = findVerifiedLocalRouterPidsOnPort(options.port);
  for (const pid of finalPids) {
    killProcessTree(pid, true);
  }

  // Brief wait for SIGKILL to take effect
  await new Promise((resolve) => setTimeout(resolve, 500));
  const final = await probeServer(options.host, options.port);
  if (!final.running || final.kind !== 'local-router') {
    try { fs.unlinkSync(STATE_PATH); } catch { /* noop */ }
    try { fs.unlinkSync(LEGACY_STATE_PATH); } catch { /* noop */ }
    console.log(`Local Router stopped on ${options.host}:${options.port}`);
    return 0;
  }

  console.error('Unable to confirm Local Router shutdown. Check running processes.');
  return 1;
}

/**
 * Cross-platform command line for a PID (best-effort, empty string on failure).
 * macOS/Linux: `ps -p PID -o command=`; Windows: PowerShell CIM query.
 */
function processCommandForPid(pid) {
  const numericPid = Number.parseInt(String(pid), 10);
  if (!Number.isInteger(numericPid) || numericPid <= 1) return '';
  if (IS_WIN) {
    const result = spawnSync(
      'powershell',
      ['-NoProfile', '-Command',
        `(Get-CimInstance Win32_Process -Filter 'ProcessId=${numericPid}').CommandLine`],
      { encoding: 'utf8', timeout: 5000, windowsHide: true }
    );
    return (result.stdout || '').trim();
  }
  const result = spawnSync('ps', ['-p', String(numericPid), '-o', 'command='], { encoding: 'utf8', timeout: 3000 });
  return (result.stdout || '').trim();
}

/** True when the command line belongs to a real ollama serve binary (not our shim, not our proxy). */
function commandLineLooksLikeOllamaServe(commandLine) {
  const line = String(commandLine || '').toLowerCase();
  if (!line) return false;
  if (line.includes('local-router') || line.includes('fvs-code')) return false;
  if (line.includes('/bin/ollama') || line.includes('\\ollama') || line.includes('ollama.exe')) {
    return line.includes('serve') || !line.includes('run');
  }
  return /(^|\/|\s)ollama(\.exe)?(\s|$)/.test(line) && (line.includes(' serve') || !line.includes(' run'));
}

/**
 * Find the supervisor (parent) PID for a process, or null when unknown.
 * macOS/Linux: `ps -o ppid=`; Windows: PowerShell CIM ParentProcessId.
 */
function parentPidForPid(pid) {
  const numericPid = Number.parseInt(String(pid), 10);
  if (!Number.isInteger(numericPid) || numericPid <= 1) return null;
  if (IS_WIN) {
    const result = spawnSync(
      'powershell',
      ['-NoProfile', '-Command',
        `(Get-CimInstance Win32_Process -Filter 'ProcessId=${numericPid}').ParentProcessId`],
      { encoding: 'utf8', timeout: 5000, windowsHide: true }
    );
    const value = Number.parseInt((result.stdout || '').trim(), 10);
    return Number.isInteger(value) && value > 0 ? value : null;
  }
  const result = spawnSync('ps', ['-p', String(numericPid), '-o', 'ppid='], { encoding: 'utf8', timeout: 3000 });
  const value = Number.parseInt((result.stdout || '').trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : null;
}

/**
 * Stop an ollama serve tree that is squatting the router port, supervisor
 * first (Ollama.app respawns its `ollama serve` child every few seconds, so
 * killing the child alone is futile). Returns a short human-readable note.
 */
async function evictOllamaSquatters(port) {
  const pids = findPidsOnPort(port);
  if (pids.length === 0) return 'no listener found (already free)';
  const notes = [];
  for (const pid of pids) {
    const commandLine = processCommandForPid(pid);
    if (!commandLineLooksLikeOllamaServe(commandLine)) {
      notes.push(`PID ${pid} (${commandLine.split(' ')[0] || 'unknown'}) left alone — not ollama serve`);
      continue;
    }
    // Supervisor first, then the child tree, so the server does not respawn.
    const parentPid = parentPidForPid(pid);
    let stoppedSupervisor = false;
    if (parentPid && parentPid !== 1 && parentPid !== pid) {
      const parentCommand = processCommandForPid(parentPid);
      // Never kill launchd/init/init-equivalents; only app supervisors.
      if (parentCommand && !/^\/sbin\/launchd\b/.test(parentCommand)) {
        killProcessTree(parentPid, true);
        notes.push(`stopped supervisor PID ${parentPid} (${parentCommand.split(' ')[0] || 'unknown'})`);
        stoppedSupervisor = true;
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
    killProcessTree(pid);
    notes.push(`stopped ollama serve PID ${pid}`);
    // Linux systemd services (parent = init) respawn their ollama serve child;
    // try a best-effort service stop when the child kill alone is not enough.
    if (!stoppedSupervisor && process.platform === 'linux') {
      spawnSync('systemctl', ['stop', 'ollama.service'], { encoding: 'utf8', timeout: 5000 });
      spawnSync('systemctl', ['--user', 'stop', 'ollama.service'], { encoding: 'utf8', timeout: 5000 });
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
  const after = findPidsOnPort(port);
  return notes.length > 0
    ? `${notes.join('; ')}${after.length > 0 ? ' — PORT STILL OCCUPIED' : ' — port free'}`
    : `port ${port} held by non-ollama process; not evicted`;
}

/**
 * Best-effort locate the real ollama binary (skipping our own shims).
 */
function findRealOllamaBinary() {
  const shimPath = path.join(SHIM_DIR, 'ollama');
  for (const candidate of whichAll('ollama')) {
    const resolved = path.resolve(candidate);
    if (resolved === path.resolve(shimPath)) continue;
    if (shimFileContainsMarker(candidate)) continue;
    return candidate;
  }
  const fallbacks = process.platform === 'darwin'
    ? ['/Applications/Ollama.app/Contents/Resources/ollama', '/usr/local/bin/ollama']
    : IS_WIN
      ? [
          path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe'),
          path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Ollama', 'ollama.exe')
        ]
      : ['/usr/local/bin/ollama', '/usr/bin/ollama'];
  for (const fb of fallbacks) {
    if (fb && fs.existsSync(fb) && !shimFileContainsMarker(fb)) return fb;
  }
  return null;
}

/**
 * Guarantee real ollama is serving on the backend port (11435): probe, and if
 * down, start `ollama serve` detached. If the router's own boot-time backend
 * spawn races us, the loser exits cleanly on EADDRINUSE — one backend wins.
 */
async function ensureOllamaBackendOnPort(backendPort) {
  const backendUrl = `http://127.0.0.1:${backendPort}`;
  const probe = await fetchWithTimeout(`${backendUrl}/api/version`);
  if (probe && probe.ok) return true;

  const binary = findRealOllamaBinary();
  if (!binary) {
    console.log(`ollama backend not running on ${backendPort} and no real ollama binary found.`);
    return false;
  }

  ensureConfigDir();
  const logPath = path.join(CONFIG_DIR, `ollama-backend-${backendPort}.log`);
  const logFd = openPrivateLogFd(logPath);
  const child = spawn(binary, ['serve'], {
    detached: true,
    stdio: ['ignore', logFd, logFd],
    env: { ...process.env, OLLAMA_HOST: `127.0.0.1:${backendPort}` }
  });
  child.unref();

  for (let i = 0; i < 40; i += 1) {
    const attempt = await fetchWithTimeout(`${backendUrl}/api/version`);
    if (attempt && attempt.ok) {
      console.log(`ollama backend ready at ${backendUrl} (PID: ${child.pid}, log: ${logPath})`);
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  console.warn(`ollama backend did not become ready at ${backendUrl}; check ${logPath}`);
  return false;
}

/**
 * Idempotently enforce the port contract on one machine: 11434 = Local Router,
 * 11435 = real ollama. When other tools attempt to start ollama (squatting
 * 11434), it is evicted and shifted to 11435 while the router serves 11434.
 * Safe to call from boot services, shell profiles, and shims on every
 * invocation. Exit codes: 0 router running, 1 router could not be started.
 */
function daemonLockPath(port) {
  return path.join(CONFIG_DIR, `daemon-${port || DEFAULT_PORT}.lock`);
}

function isPidAliveLocal(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

/**
 * Inspect whether another supervisor (e.g., Desktop App `daemon.rs` during an
 * upgrade or restart) currently holds the atomic startup lock for `port`.
 * Automatically clears stale locks whose owning PID is dead or older than 45s.
 */
function isDaemonLockActive(port) {
  const lockPath = daemonLockPath(port);
  try {
    if (!fs.existsSync(lockPath)) return false;
    const st = fs.statSync(lockPath);
    const raw = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    const ageMs = Date.now() - (Date.parse(raw?.acquiredAt || '') || st.mtimeMs);
    if (raw?.pid && raw.pid !== process.pid && isPidAliveLocal(raw.pid) && ageMs < 45_000) {
      return true;
    }
    try { fs.unlinkSync(lockPath); } catch { /* raced */ }
    return false;
  } catch {
    return false;
  }
}

function acquireDaemonLock(port, owner = 'cli') {
  ensureConfigDir();
  const lockPath = daemonLockPath(port);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, 'wx', 0o600);
      try {
        fs.writeFileSync(
          fd,
          `${JSON.stringify({ pid: process.pid, owner, port, acquiredAt: new Date().toISOString() })}\n`,
          'utf8'
        );
      } finally {
        fs.closeSync(fd);
      }
      return { lockPath, pid: process.pid };
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        if (!isDaemonLockActive(port)) continue;
        return null;
      }
      return null;
    }
  }
  return null;
}

function releaseDaemonLock(handle) {
  if (!handle || !handle.lockPath) return;
  try {
    const raw = JSON.parse(fs.readFileSync(handle.lockPath, 'utf8'));
    if (raw && raw.pid === handle.pid) {
      fs.unlinkSync(handle.lockPath);
    }
  } catch { /* already gone */ }
}

async function cmdEnsure(options) {
  const current = await probeServer(options.host, options.port);
  if (current.running && current.kind === 'local-router') {
    await ensureOllamaBackendOnPort(OLLAMA_BACKEND_PORT);
    console.log(`Local Router already enforcing ${options.host}:${options.port} (ollama backend on ${OLLAMA_BACKEND_PORT}).`);
    return 0;
  }
  const lock = acquireDaemonLock(options.port, 'cli-ensure');
  if (!lock) {
    // Another owner (e.g., Desktop App upgrading/restarting) is already transitioning
    // this port — wait briefly and re-probe instead of spawning a duplicate server.
    for (let i = 0; i < 16; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const recheck = await probeServer(options.host, options.port);
      if (recheck.running && recheck.kind === 'local-router') {
        return 0;
      }
      if (!isDaemonLockActive(options.port)) break;
    }
    const retryLock = acquireDaemonLock(options.port, 'cli-ensure');
    if (!retryLock) return 0;
    try {
      return await cmdEnsureUnlocked(options);
    } finally {
      releaseDaemonLock(retryLock);
    }
  }
  try {
    return await cmdEnsureUnlocked(options);
  } finally {
    releaseDaemonLock(lock);
  }
}

async function cmdEnsureUnlocked(options) {
  const current = await probeServer(options.host, options.port);
  if (current.running && current.kind === 'local-router') {
    await ensureOllamaBackendOnPort(OLLAMA_BACKEND_PORT);
    return 0;
  }
  if (current.running) {
    if (options.noEvict) {
      console.error(`Port ${options.port} held by ${current.kind}; --no-evict set, not evicting.`);
      return 1;
    }
    if (current.kind !== 'ollama-compatible') {
      console.error(`Port ${options.port} held by ${current.kind}; refusing to evict a non-ollama server.`);
      return 1;
    }
    console.log(`Foreign ollama server holds ${options.port}; evicting (supervisor first)...`);
    console.log(await evictOllamaSquatters(options.port));
  }
  const started = await cmdStart(options);
  if (started === 0) {
    await ensureOllamaBackendOnPort(OLLAMA_BACKEND_PORT);
    return 0;
  }
  return 1;
}

function bashSingleQuote(value) {
  return `'${String(value).replace(/'/g, `'\"'\"'`)}'`;
}

function whichAll(commandName) {
  if (IS_WIN) {
    // Windows: `where` prints each match on its own line (CRLF); exits 1 when nothing matches.
    const result = spawnSync('where', [commandName], { encoding: 'utf8', shell: true });
    const lines = (result.stdout || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    return Array.from(new Set(lines));
  }
  const result = spawnSync('sh', ['-lc', `which -a ${commandName} 2>/dev/null || true`], { encoding: 'utf8' });
  const lines = (result.stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return Array.from(new Set(lines));
}

function parseCustomRouteTarget(rawValue) {
  const raw = String(rawValue || '').trim();
  if (!raw) {
    throw new Error('Missing custom route target. Use: local-router route custom localhost:11500');
  }

  const normalized = raw.replace(/^https?:\/\//i, '');
  if (normalized.includes('/')) {
    throw new Error('Custom route must be host:port without path.');
  }

  const separator = normalized.lastIndexOf(':');
  if (separator <= 0 || separator === normalized.length - 1) {
    throw new Error(`Invalid custom route target: ${raw}. Expected localhost:port`);
  }

  const host = normalized.slice(0, separator).trim().toLowerCase();
  const port = Number.parseInt(normalized.slice(separator + 1).trim(), 10);
  if (!['localhost', '127.0.0.1'].includes(host)) {
    throw new Error(`Unsupported host: ${host}. Use localhost or 127.0.0.1 only.`);
  }
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`Invalid custom route port: ${port}. Use a port in 1024-65535.`);
  }
  if (port === DEFAULT_PORT) {
    throw new Error(`Custom route port must not be ${DEFAULT_PORT}; use route set for the default Ollama port.`);
  }

  return { host, port };
}

async function validateCustomRouteTarget(target) {
  const current = await probeServer(target.host, target.port);
  if (current.running && current.kind !== 'local-router') {
    throw new Error(
      `Cannot set custom route ${target.host}:${target.port}; port is already used by ${current.kind}.`
    );
  }
}

function renderOllamaShim(realOllamaPath, routeMode, target) {
  const serveArgs = routeMode === 'custom'
    ? `start --foreground --host ${target.host} --port ${target.port}`
    : 'start --foreground';
  const routerHost = routeMode === 'custom' ? target.host : '127.0.0.1';
  const routerPort = routeMode === 'custom' ? target.port : DEFAULT_PORT;

  // Always-route contract (operator directive, 2026-09-01): ANY ollama.cli
  // invocation from ANY tool must (1) ensure Local Router is up — starting it
  // in the background if not — and (2) talk to the router on the standard
  // port, never to a bare ollama. The real binary serves only as the
  // router's backend (port 11435) when `ollama serve` is requested.
  return [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    SHIM_MARKER,
    `REAL_OLLAMA=${bashSingleQuote(realOllamaPath)}`,
    'LOCAL_ROUTER_BIN="${LOCAL_ROUTER_BIN:-${FVS_CODE_BIN:-local-router}}"',
    `ROUTER_PROBE="http://${routerHost}:${routerPort}/api/version"`,
    '',
    '# Escape hatch: LOCAL_ROUTER_NO_SHIM=1 bypasses the router entirely.',
    'if [[ "${LOCAL_ROUTER_NO_SHIM:-0}" == "1" ]]; then',
    '  exec "$REAL_OLLAMA" "$@"',
    'fi',
    '',
    '# ALWAYS-ROUTE: ensure the router is up before anything else. A stale',
    '# router from another tool start counts — one router per machine.',
    'router_up() { curl -sf -m 2 "$ROUTER_PROBE" >/dev/null 2>&1; }',
    'if ! router_up; then',
    '  # Not running: start the router detached (its own session, survives',
    '  # this shell), then wait briefly for the probe to come up.',
    `  "$LOCAL_ROUTER_BIN" ${serveArgs} >/dev/null 2>&1 &`,
    '  disown || true',
    '  for _ in $(seq 1 20); do',
    '    router_up && break',
    '    sleep 0.5',
    '  done',
    'fi',
    '',
    'if [[ "${1:-}" == "serve" ]]; then',
    '  # `ollama serve` requested: run the REAL ollama as the router\'s backend',
    '  # on 11435 (the router on 11434 proxies to it), keep both alive for the',
    '  # lifetime of this invocation, and exec the router in the foreground.',
    '  if ! curl -sf -m 2 http://127.0.0.1:11435/api/version >/dev/null 2>&1; then',
    '    export OLLAMA_HOST="127.0.0.1:11435"',
    '    "$REAL_OLLAMA" serve >/dev/null 2>&1 &',
    '    OLLAMA_PID=$!',
    '    trap "kill $OLLAMA_PID 2>/dev/null || true" EXIT',
    '  fi',
    '  export LOCAL_ROUTER_PROVIDER_OLLAMA_BASE_URL="http://127.0.0.1:11435/v1"',
    '  export OLLAMA_API_KEY="local-router-ollama" # nosec: loopback placeholder',
    `  exec "$LOCAL_ROUTER_BIN" ${serveArgs}`,
    'fi',
    '',
    '# Non-serve invocations (list, run, pull, ps, ...) talk to the ROUTER.',
    '# A blank host, or the local backend host that route set pins for the',
    '# desktop app (127.0.0.1:11435), is not a caller pin. Any other host is',
    '# a remote the caller chose and is left alone. Same rule on every OS.',
    'ollama_host_norm="${OLLAMA_HOST:-}"',
    'ollama_host_norm="${ollama_host_norm#http://}"',
    'ollama_host_norm="${ollama_host_norm#https://}"',
    'ollama_host_norm="${ollama_host_norm%/}"',
    'case "$ollama_host_norm" in',
    '  ""|127.0.0.1:11435|localhost:11435|"[::1]:11435")',
    `    export OLLAMA_HOST="${routerHost}:${routerPort}"`,
    '    ;;',
    'esac',
    'exec "$REAL_OLLAMA" "$@"',
    ''
  ].join('\n');
}

function renderWindowsOllamaCmd(realOllamaPath, routeMode, target) {
  const routerHost = routeMode === 'custom' ? target.host : '127.0.0.1';
  const routerPort = routeMode === 'custom' ? target.port : DEFAULT_PORT;
  const serveArgs = routeMode === 'custom'
    ? `start --foreground --host ${target.host} --port ${target.port}`
    : 'start --foreground';

  return [
    '@echo off',
    'setlocal enabledelayedexpansion',
    SHIM_MARKER,
    `set "REAL_OLLAMA=${realOllamaPath}"`,
    'set "LOCAL_ROUTER_BIN=%LOCAL_ROUTER_BIN%"',
    'if "%LOCAL_ROUTER_BIN%"=="" set "LOCAL_ROUTER_BIN=local-router"',
    `set "ROUTER_PROBE=http://${routerHost}:${routerPort}/api/version"`,
    '',
    'rem Escape hatch: LOCAL_ROUTER_NO_SHIM=1 bypasses the router entirely.',
    'if "%LOCAL_ROUTER_NO_SHIM%"=="1" (',
    '  "%REAL_OLLAMA%" %*',
    '  exit /b !ERRORLEVEL!',
    ')',
    '',
    'rem ALWAYS-ROUTE: ensure Local Router is running before anything else.',
    'curl -sf -m 2 "%ROUTER_PROBE%" >nul 2>&1',
    'if errorlevel 1 (',
    `  start /B "" "%LOCAL_ROUTER_BIN%" ${serveArgs} >nul 2>&1`,
    '  for /L %%i in (1,1,20) do (',
    '    curl -sf -m 2 "%ROUTER_PROBE%" >nul 2>&1 && goto router_up',
    '    timeout /t 1 /nobreak >nul 2>&1',
    '  )',
    ')',
    ':router_up',
    '',
    'if /i "%~1"=="serve" (',
    '  curl -sf -m 2 "http://127.0.0.1:11435/api/version" >nul 2>&1',
    '  if errorlevel 1 (',
    '    set "OLLAMA_HOST=127.0.0.1:11435"',
    '    start /B "" "%REAL_OLLAMA%" serve >nul 2>&1',
    '  )',
    '  set "LOCAL_ROUTER_PROVIDER_OLLAMA_BASE_URL=http://127.0.0.1:11435/v1"',
    '  set "OLLAMA_API_KEY=local-router-ollama"',
    `  "%LOCAL_ROUTER_BIN%" ${serveArgs}`,
    '  exit /b !ERRORLEVEL!',
    ')',
    '',
    'set "HOSTNORM=%OLLAMA_HOST%"',
    'if /i "%HOSTNORM:~0,7%"=="http://" set "HOSTNORM=%HOSTNORM:~7%"',
    'if /i "%HOSTNORM:~0,8%"=="https://" set "HOSTNORM=%HOSTNORM:~8%"',
    'if /i "%HOSTNORM:~-1%"=="/" set "HOSTNORM=%HOSTNORM:~0,-1%"',
    'if "%HOSTNORM%"=="" set "OLLAMA_HOST=' + routerHost + ':' + routerPort + '"',
    'if /i "%HOSTNORM%"=="127.0.0.1:11435" set "OLLAMA_HOST=' + routerHost + ':' + routerPort + '"',
    'if /i "%HOSTNORM%"=="localhost:11435" set "OLLAMA_HOST=' + routerHost + ':' + routerPort + '"',
    '"%REAL_OLLAMA%" %*',
    'exit /b !ERRORLEVEL!',
    ''
  ].join('\r\n');
}

function renderWindowsOllamaPs1(realOllamaPath, routeMode, target) {
  const routerHost = routeMode === 'custom' ? target.host : '127.0.0.1';
  const routerPort = routeMode === 'custom' ? target.port : DEFAULT_PORT;
  const serveArgs = routeMode === 'custom'
    ? `@("start", "--foreground", "--host", "${target.host}", "--port", "${target.port}")`
    : `@("start", "--foreground")`;

  return [
    '# local-router ollama shim',
    `$RealOllama = "${realOllamaPath}"`,
    '$LocalRouterBin = if ($env:LOCAL_ROUTER_BIN) { $env:LOCAL_ROUTER_BIN } else { "local-router" }',
    `$RouterProbe = "http://${routerHost}:${routerPort}/api/version"`,
    '',
    'if ($env:LOCAL_ROUTER_NO_SHIM -eq "1") {',
    '    & $RealOllama @args',
    '    exit $LASTEXITCODE',
    '}',
    '',
    'function Test-RouterUp {',
    '    try {',
    '        $null = Invoke-RestMethod -Uri $RouterProbe -TimeoutSec 2 -ErrorAction Stop',
    '        return $true',
    '    } catch {',
    '        return $false',
    '    }',
    '}',
    '',
    'if (-not (Test-RouterUp)) {',
    `    Start-Process -FilePath $LocalRouterBin -ArgumentList ${serveArgs} -WindowStyle Hidden`,
    '    for ($i = 0; $i -lt 20; $i++) {',
    '        if (Test-RouterUp) { break }',
    '        Start-Sleep -Milliseconds 500',
    '    }',
    '}',
    '',
    'if ($args.Count -gt 0 -and $args[0] -eq "serve") {',
    '    $backendUp = $false',
    '    try {',
    '        $null = Invoke-RestMethod -Uri "http://127.0.0.1:11435/api/version" -TimeoutSec 2 -ErrorAction Stop',
    '        $backendUp = $true',
    '    } catch {}',
    '    if (-not $backendUp) {',
    '        $env:OLLAMA_HOST = "127.0.0.1:11435"',
    '        Start-Process -FilePath $RealOllama -ArgumentList "serve" -WindowStyle Hidden',
    '    }',
    '    $env:LOCAL_ROUTER_PROVIDER_OLLAMA_BASE_URL = "http://127.0.0.1:11435/v1"',
    '    $env:OLLAMA_API_KEY = "local-router-ollama" # nosec: loopback placeholder',
    `    & $LocalRouterBin ${serveArgs}`,
    '    exit $LASTEXITCODE',
    '}',
    '',
    '$hostNorm = $env:OLLAMA_HOST',
    'if ($hostNorm) { $hostNorm = $hostNorm -replace \'^https?://\',\'\' -replace \'/$\' ,\'\' }',
    'if (-not $hostNorm -or $hostNorm -in @(\'127.0.0.1:11435\', \'localhost:11435\', \'[::1]:11435\')) {',
    `    $env:OLLAMA_HOST = "${routerHost}:${routerPort}"`,
    '}',
    '& $RealOllama @args',
    'exit $LASTEXITCODE',
    ''
  ].join('\r\n');
}

// launchctl load -w is a no-op for a job that is ALREADY loaded: launchd keeps
// its cached definition and silently ignores the rewritten plist on disk. The
// watchdog then keeps running stale ProgramArguments — for example a node path
// that has since moved or been pruned — and only fails once that binary is
// gone, with no error at install time. Boot the job out first so the plist on
// disk is always authoritative.
//
// Returns true only when launchd confirms the job is registered. A caller that
// prints "installed" without checking this would lie: a sandboxed or
// non-GUI-context process can be denied the launchd write (error 5) even
// though the plist was written successfully.
function launchAgentRegistered(label) {
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  if (uid === null) return false;
  const probe = spawnSync('launchctl', ['print', `gui/${uid}/${label}`], { stdio: 'ignore' });
  return probe.status === 0;
}

function reloadLaunchAgent(plistPath, label) {
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  if (uid !== null) {
    const domain = `gui/${uid}`;
    spawnSync('launchctl', ['bootout', `${domain}/${label}`], { stdio: 'ignore' });
    spawnSync('launchctl', ['bootstrap', domain, plistPath], { stdio: 'ignore' });
    if (launchAgentRegistered(label)) return true;
  }
  // Fallback for macOS releases without the bootstrap subcommand, or a domain
  // that refuses to bootstrap the job. `launchctl load` exits 0 even when it
  // fails, so its exit code proves nothing — confirm against the domain.
  spawnSync('launchctl', ['unload', plistPath], { stdio: 'ignore' });
  spawnSync('launchctl', ['load', '-w', plistPath], { stdio: 'ignore' });
  return launchAgentRegistered(label);
}

// Report the real registration outcome instead of a blanket checkmark, and
// hand back the exact command to run when launchd refused us.
function reportLaunchAgentResult(ok, plistPath, label, successMessage) {
  if (ok) {
    console.log(successMessage);
    return;
  }
  console.log(`⚠ LaunchAgent written but NOT registered: ${plistPath}`);
  console.log('  launchd rejected the registration from this process. Load it from a normal');
  console.log('  Terminal window (it also loads automatically at next login):');
  console.log(`    launchctl bootstrap gui/$(id -u) "${plistPath}"`);
}

/**
 * Write and (re)load the macOS watchdog LaunchAgent for a given ensure target.
 *
 * Extracted from `setupDesktopAndServiceAutostart` (which only runs on
 * `route set`) so an EXISTING install can be brought up to the current
 * supervision policy without re-running routing setup. That matters because the
 * plist encodes recovery behaviour: an install created before 2026-11-20 still
 * carries `StartInterval 120` and no `Crashed` key, so a crashed router stays
 * dead for up to two minutes no matter what the code does.
 *
 * Returns `{ ok, plistPath, label }` — `ok` is launchd's confirmation, not the
 * success of writing the file.
 */
function installWatchdogLaunchAgent(ensureArgs) {
  const launchAgentsDir = path.join(os.homedir(), 'Library', 'LaunchAgents');
  fs.mkdirSync(launchAgentsDir, { recursive: true });
  const plistPath = path.join(launchAgentsDir, 'com.localrouter.daemon.plist');
  const label = 'com.localrouter.daemon';
  const programArgs = [
    process.execPath,
    path.join(__dirname, 'local-router.js'),
    ...ensureArgs
  ];
  const plistContent = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '    <key>Label</key>',
    `    <string>${label}</string>`,
    '    <key>ProgramArguments</key>',
    '    <array>',
    ...programArgs.map((arg) => `        <string>${arg}</string>`),
    '    </array>',
    '    <key>RunAtLoad</key>',
    '    <true/>',
    // Crash recovery is KeepAlive's job, not StartInterval's. The old pair
    // (`StartInterval` 120 + `KeepAlive{SuccessfulExit:false}`) meant a crashed
    // router stayed dead until the next two-minute tick — long enough for an
    // agent turn to fail and be retried against a dead port. `Crashed: true`
    // asks launchd to restart on an abnormal exit immediately;
    // `SuccessfulExit: false` keeps a deliberate stop stopped. The 15 s throttle
    // bounds a restart loop so a broken boot cannot spin.
    '    <key>KeepAlive</key>',
    '    <dict>',
    '        <key>SuccessfulExit</key>',
    '        <false/>',
    '        <key>Crashed</key>',
    '        <true/>',
    '    </dict>',
    '    <key>ThrottleInterval</key>',
    '    <integer>15</integer>',
    '    <key>StandardOutPath</key>',
    `    <string>${path.join(CONFIG_DIR, 'launchd.log')}</string>`,
    '    <key>StandardErrorPath</key>',
    `    <string>${path.join(CONFIG_DIR, 'launchd.err')}</string>`,
    '</dict>',
    '</plist>'
  ].join('\n');
  tightenPrivateLogFile(path.join(CONFIG_DIR, 'launchd.log'));
  tightenPrivateLogFile(path.join(CONFIG_DIR, 'launchd.err'));
  fs.writeFileSync(plistPath, plistContent, { encoding: 'utf8', mode: 0o600 });
  const ok = reloadLaunchAgent(plistPath, label);
  return { ok, plistPath, label, plistContent };
}

/**
 * `supervise` — install or refresh the crash watchdog without touching routing.
 *
 * Two modes:
 *  - default: write + (re)load the launchd plist, print the effective policy.
 *  - `--run`: the long-lived supervisor loop the plist invokes. Kept in this file
 *    so the supervised behaviour and the plist that launches it cannot drift.
 *
 * Why `--run` exists (measured 2026-11-20): the installed watchdog ran `ensure`,
 * which is a ONE-SHOT — it confirms the router is up and exits 0. launchd then
 * has no process left to supervise, so `KeepAlive.Crashed` never fires and the
 * only recovery was the `StartInterval` tick. With the old 120 s interval a
 * router killed with `kill -9` stayed dead for up to two minutes; verified live
 * (`launchctl print` showed `state = not running, runs = 1, last exit code = 0`).
 * A supervisor that stays alive and re-ensures is what actually makes the
 * restart prompt.
 */
function cmdSupervise(options) {
  if (options.run) return runSupervisorLoop(options);
  if (IS_WIN) {
    console.log('supervise: on Windows the watchdog is a Scheduled Task.');
    console.log('Run `local-router route set` to (re)install it; the macOS LaunchAgent');
    console.log('policy described here has no Windows equivalent.');
    return 0;
  }
  if (process.platform !== 'darwin') {
    console.log('supervise: only macOS (launchd) and Windows are supported.');
    return 1;
  }
  const ensureArgs = ['supervise', '--run', '--host', options.host, '--port', String(options.port)];
  const installed = installWatchdogLaunchAgent(ensureArgs);
  console.log(`Watchdog plist: ${installed.plistPath}`);
  console.log('Policy:');
  console.log('  process                 = `supervise --run` (stays alive and re-ensures)');
  console.log('  KeepAlive.Crashed       = true   (restart immediately after an abnormal exit)');
  console.log('  KeepAlive.SuccessfulExit= false  (a deliberate stop stays stopped)');
  console.log('  ThrottleInterval        = 15 s   (bounds a restart loop)');
  console.log('  StartInterval           = 600 s  (drift correction if the port is lost)');
  reportLaunchAgentResult(
    installed.ok,
    installed.plistPath,
    installed.label,
    `✓ watchdog active for ${options.host}:${options.port}`
  );
  if (!installed.ok) return 1;
  return 0;
}

/**
 * The supervisor loop. Never resolves: it is meant to be the process launchd
 * watches, so it must outlive individual router instances.
 *
 * Recovery is deliberately not a single failed probe — a router that is busy
 * booting, or one request that timed out, must not trigger a restart. Three
 * consecutive failures (~15 s at the 5 s cadence) means genuinely gone.
 */
async function runSupervisorLoop(options) {
  const probeUrl = `http://${options.host}:${options.port}/api/version`;
  const POLL_MS = Number(process.env.LOCAL_ROUTER_SUPERVISE_POLL_MS) > 0
    ? Number(process.env.LOCAL_ROUTER_SUPERVISE_POLL_MS)
    : 5000;
  const FAILURES_BEFORE_RESTART = 3;
  let consecutiveFailures = 0;
  let restarting = false;

  const stamp = () => new Date().toISOString();
  const probe = async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      try {
        const res = await fetch(probeUrl, { signal: controller.signal });
        return res.ok;
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return false;
    }
  };

  const ensureRunning = async () => {
    if (restarting) return;
    if (isDaemonLockActive(options.port)) {
      console.log(`[supervise] ${stamp()} another owner holds daemon-${options.port}.lock — deferring restart`);
      consecutiveFailures = 0;
      return;
    }
    restarting = true;
    try {
      console.log(`[supervise] ${stamp()} router is down — re-ensuring ${options.host}:${options.port}`);
      await cmdEnsure({ ...options, noEvict: true });
      // Give a cold boot a moment before the loop starts judging again.
      for (let attempt = 0; attempt < 40; attempt += 1) {
        if (await probe()) {
          console.log(`[supervise] ${stamp()} router is back`);
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    } catch (error) {
      console.error(`[supervise] ${stamp()} ensure failed: ${error?.message || error}`);
    } finally {
      consecutiveFailures = 0;
      restarting = false;
    }
  };

  console.log(`[supervise] ${stamp()} watching ${probeUrl} every ${POLL_MS}ms`);
  // A first ensure covers the case where launchd starts the supervisor while the
  // router is not yet running (fresh login, or right after a reboot).
  if (!(await probe())) await ensureRunning();

  // An interval, not a recursive timer: it cannot stack if one probe is slow.
  setInterval(() => {
    void (async () => {
      const healthy = await probe();
      if (healthy) {
        if (consecutiveFailures > 0) {
          console.log(`[supervise] ${stamp()} router answering again`);
        }
        consecutiveFailures = 0;
        return;
      }
      consecutiveFailures += 1;
      if (consecutiveFailures >= FAILURES_BEFORE_RESTART) {
        await ensureRunning();
      }
    })();
  }, POLL_MS);

  return 0;
}

function setupDesktopAndServiceAutostart(routeMode, target) {  const routerHost = routeMode === 'custom' ? target.host : '127.0.0.1';
  const routerPort = routeMode === 'custom' ? target.port : DEFAULT_PORT;
  const ensureArgs = routeMode === 'custom'
    ? ['supervise', '--run', '--host', routerHost, '--port', String(routerPort)]
    : ['supervise', '--run'];
  const ensureArgsStr = ensureArgs.join(' ');

  if (process.platform === 'darwin') {
    // 1. launchctl setenv covers the CURRENT GUI session immediately...
    try {
      const setenv = spawnSync('launchctl', ['setenv', 'OLLAMA_HOST', '127.0.0.1:11435'], { stdio: 'ignore' });
      if (setenv.status === 0) {
        console.log('✓ macOS GUI environment: launchctl setenv OLLAMA_HOST 127.0.0.1:11435');
      } else {
        // "Not privileged to set domain environment" — a sandboxed or
        // non-GUI-context process cannot write the session env. The agent
        // below still pins it at next login, so this is a warning, not a
        // failure, but claiming success here would hide it.
        console.log('⚠ macOS GUI environment NOT updated: launchctl setenv was denied.');
        console.log('  The persistent LaunchAgent still pins OLLAMA_HOST=127.0.0.1:11435 at login.');
      }
    } catch {}

    // ...and a per-user LaunchAgent plist makes it PERSISTENT across reboots
    // (launchctl setenv alone is session-scoped; after a reboot an
    // autostarting Ollama.app would otherwise re-hijack 11434).
    try {
      const launchAgentsDir = path.join(os.homedir(), 'Library', 'LaunchAgents');
      fs.mkdirSync(launchAgentsDir, { recursive: true });
      const envPlistPath = path.join(launchAgentsDir, 'com.localrouter.ollama-host.plist');
      const envPlistContent = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        '<plist version="1.0">',
        '<dict>',
        '    <key>Label</key>',
        '    <string>com.localrouter.ollama-host</string>',
        '    <key>ProgramArguments</key>',
        '    <array>',
        '        <string>/bin/launchctl</string>',
        '        <string>setenv</string>',
        '        <string>OLLAMA_HOST</string>',
        '        <string>127.0.0.1:11435</string>',
        '    </array>',
        '    <key>RunAtLoad</key>',
        '    <true/>',
        '</dict>',
        '</plist>'
      ].join('\n');
      fs.writeFileSync(envPlistPath, envPlistContent, 'utf8');
      const envOk = reloadLaunchAgent(envPlistPath, 'com.localrouter.ollama-host');
      reportLaunchAgentResult(envOk, envPlistPath, 'com.localrouter.ollama-host',
        `✓ macOS persistent OLLAMA_HOST agent installed: ${envPlistPath}`);
    } catch (err) {
      console.log(`ℹ Persistent OLLAMA_HOST agent notice: ${err.message}`);
    }

    // 2. Watchdog LaunchAgent: ensures the router owns 11434 at boot AND
    //    re-enforces the contract when it has died or lost the port. The policy
    //    (instant restart on crash, 15 s throttle, 600 s drift tick) lives in
    //    `installWatchdogLaunchAgent` so `supervise` can refresh an existing
    //    install without re-running routing setup.
    try {
      const installed = installWatchdogLaunchAgent(ensureArgs);
      reportLaunchAgentResult(installed.ok, installed.plistPath, installed.label,
        `✓ macOS ensure watchdog LaunchAgent installed: ${installed.plistPath}`);
    } catch (err) {
      console.log(`ℹ LaunchAgent registration notice: ${err.message}`);
    }
  } else if (IS_WIN) {
    // 1. Set Windows User environment variable so Windows Ollama desktop app binds to port 11435
    try {
      spawnSync('powershell', ['-NoProfile', '-Command', `[Environment]::SetEnvironmentVariable("OLLAMA_HOST", "127.0.0.1:11435", "User")`], { stdio: 'ignore' });
      console.log('✓ Windows User environment: OLLAMA_HOST=127.0.0.1:11435 registered.');
    } catch {}

    // 2. Startup launcher + scheduled-task watchdog: enforce the contract at
    //    logon and re-enforce it every 5 minutes (evicts hijacking ollama,
    //    restarts the router if it died).
    try {
      const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
      const startupDir = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
      if (fs.existsSync(startupDir)) {
        const vbsPath = path.join(startupDir, 'LocalRouter.vbs');
        const ensureCmd = `cmd /c local-router ${ensureArgsStr}`;
        const vbsContent = [
          'Set WshShell = CreateObject("WScript.Shell")',
          `WshShell.Run "${ensureCmd}", 0, False`
        ].join('\r\n');
        fs.writeFileSync(vbsPath, vbsContent, 'utf8');
        console.log(`✓ Windows Startup launcher installed: ${vbsPath}`);
        spawnSync('schtasks', [
          '/Create', '/F', '/SC', 'MINUTE', '/MO', '5',
          '/TN', 'LocalRouterEnsure',
          '/TR', `local-router ${ensureArgsStr}`
        ], { encoding: 'utf8', timeout: 10000 });
        console.log('✓ Windows watchdog scheduled task installed: LocalRouterEnsure (every 5 minutes).');
      }
    } catch (err) {
      console.log(`ℹ Windows Startup script notice: ${err.message}`);
    }
  } else {
    // Linux / WSL
    // 1. Environment.d config for user desktop sessions
    try {
      const envDir = path.join(os.homedir(), '.config', 'environment.d');
      fs.mkdirSync(envDir, { recursive: true });
      fs.writeFileSync(path.join(envDir, 'ollama.conf'), 'OLLAMA_HOST=127.0.0.1:11435\n', 'utf8');
      console.log('✓ Linux user session environment: ~/.config/environment.d/ollama.conf');
    } catch {}

    // 2. systemd user service + timer: enforce at boot and re-enforce every
    //    5 minutes. WSL defaults to systemd since 2022 but may still run
    //    without it — the XDG autostart entry below is the fallback there.
    try {
      const systemdDir = path.join(os.homedir(), '.config', 'systemd', 'user');
      fs.mkdirSync(systemdDir, { recursive: true });
      const localRouterBin = path.join(__dirname, 'local-router.js');
      // KillMode=process: ensure may spawn long-lived children (e.g. the ollama
      // backend on 11435). The default control-group kill would reap them the
      // moment this oneshot run exits, so the backend could never persist.
      const serviceContent = [
        '[Unit]',
        'Description=Local Router port-contract watchdog (11434=router, 11435=ollama)',
        '',
        '[Service]',
        'Type=oneshot',
        'KillMode=process',
        // Persist the operator's bind posture so watchdog-spawned daemons keep
        // it across restarts (e.g. WSL deployments fronted by a Windows netsh
        // portproxy need 0.0.0.0; loopback-only remains the default).
        ...(process.env.LOCAL_ROUTER_BIND_ALL === 'true'
          ? ['Environment=LOCAL_ROUTER_BIND_ALL=true']
          : []),
        `ExecStart=${process.execPath} ${localRouterBin} ${ensureArgsStr}`,
        ''
      ].join('\n');
      fs.writeFileSync(path.join(systemdDir, 'local-router-ensure.service'), serviceContent, 'utf8');
      const timerContent = [
        '[Unit]',
        'Description=Re-enforce Local Router port contract every 5 minutes',
        '',
        '[Timer]',
        'OnBootSec=30',
        'OnUnitActiveSec=300',
        '',
        '[Install]',
        'WantedBy=timers.target',
        ''
      ].join('\n');
      fs.writeFileSync(path.join(systemdDir, 'local-router-ensure.timer'), timerContent, 'utf8');
      spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' });
      spawnSync('systemctl', ['--user', 'enable', '--now', 'local-router-ensure.timer'], { stdio: 'ignore' });
      console.log('✓ Linux systemd user timer installed: local-router-ensure.timer (every 5 minutes).');
    } catch (err) {
      console.log(`ℹ systemd user timer notice: ${err.message}`);
    }

    // 3. Desktop autostart entry (non-systemd fallback: plain Linux and WSL)
    try {
      const autostartDir = path.join(os.homedir(), '.config', 'autostart');
      fs.mkdirSync(autostartDir, { recursive: true });
      const desktopContent = [
        '[Desktop Entry]',
        'Type=Application',
        `Exec=${process.execPath} ${path.join(__dirname, 'local-router.js')} ${ensureArgsStr}`,
        'Hidden=false',
        'NoDisplay=true',
        'X-GNOME-Autostart-enabled=true',
        'Name=Local Router',
        'Comment=Local Ollama and OpenAI model router'
      ].join('\n');
      fs.writeFileSync(path.join(autostartDir, 'local-router.desktop'), desktopContent, 'utf8');
      console.log('✓ Linux desktop autostart entry: ~/.config/autostart/local-router.desktop');
    } catch {}
  }
}

function removeDesktopAndServiceAutostart() {
  if (process.platform === 'darwin') {
    try {
      spawnSync('launchctl', ['unsetenv', 'OLLAMA_HOST'], { stdio: 'ignore' });
      const launchAgentsDir = path.join(os.homedir(), 'Library', 'LaunchAgents');
      // Both agents must go. Leaving com.localrouter.ollama-host.plist behind
      // would re-pin OLLAMA_HOST to 11435 at every login, so a later real
      // Ollama.app install would bind the backend port and fight the router.
      for (const label of ['com.localrouter.daemon', 'com.localrouter.ollama-host']) {
        const plistPath = path.join(launchAgentsDir, `${label}.plist`);
        if (!fs.existsSync(plistPath)) continue;
        const uid = typeof process.getuid === 'function' ? process.getuid() : null;
        if (uid !== null) {
          spawnSync('launchctl', ['bootout', `gui/${uid}/${label}`], { stdio: 'ignore' });
        }
        spawnSync('launchctl', ['unload', plistPath], { stdio: 'ignore' });
        fs.unlinkSync(plistPath);
        console.log(`Removed macOS LaunchAgent: ${plistPath}`);
      }
    } catch {}
  } else if (IS_WIN) {
    try {
      spawnSync('powershell', ['-NoProfile', '-Command', `[Environment]::SetEnvironmentVariable("OLLAMA_HOST", $null, "User")`], { stdio: 'ignore' });
      const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
      const vbsPath = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'LocalRouter.vbs');
      if (fs.existsSync(vbsPath)) {
        fs.unlinkSync(vbsPath);
        console.log(`Removed Windows Startup launcher: ${vbsPath}`);
      }
    } catch {}
  } else {
    try {
      const envPath = path.join(os.homedir(), '.config', 'environment.d', 'ollama.conf');
      if (fs.existsSync(envPath)) fs.unlinkSync(envPath);
      const desktopPath = path.join(os.homedir(), '.config', 'autostart', 'local-router.desktop');
      if (fs.existsSync(desktopPath)) fs.unlinkSync(desktopPath);
    } catch {}
  }
}

function shimFileContainsMarker(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buffer = Buffer.alloc(4096);
      const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, 0);
      const head = buffer.subarray(0, bytesRead).toString('utf8');
      return head.includes(SHIM_MARKER) || head.includes(LEGACY_SHIM_MARKER) || head.includes(SERVICE_SHIM_MARKER);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function resolveRealServiceBinary(serviceTarget) {
  const shimPathResolved = path.resolve(serviceTarget.shimPath);
  for (const candidate of whichAll(serviceTarget.command)) {
    const candidateResolved = path.resolve(candidate);
    if (candidateResolved === shimPathResolved) {
      if (shimFileContainsMarker(candidate)) {
        continue; // our own previous shim — look further down PATH
      }
      try {
        const realTarget = fs.realpathSync(candidate);
        if (path.resolve(realTarget) !== shimPathResolved) {
          // A symlink lives at the shim path: the link target survives replacing
          // the symlink with our shim.
          return realTarget;
        }
      } catch {
        // Fall through and keep looking.
      }
      continue;
    }
    if (shimFileContainsMarker(candidate)) {
      continue; // stale Local Router shim elsewhere in PATH
    }
    if (IS_WIN && (candidate.toLowerCase().endsWith('.cmd') || candidate.toLowerCase().endsWith('.ps1'))) {
      if (shimFileContainsMarker(candidate)) continue;
    }
    return candidate;
  }

  // Cross-platform standard binary fallback locations
  if (serviceTarget.command === 'ollama') {
    const fallbacks = process.platform === 'darwin'
      ? ['/Applications/Ollama.app/Contents/Resources/ollama', '/usr/local/bin/ollama']
      : IS_WIN
        ? [
            path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe'),
            path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Ollama', 'ollama.exe')
          ]
        : ['/usr/local/bin/ollama', '/usr/bin/ollama'];
    for (const fb of fallbacks) {
      if (fb && fs.existsSync(fb) && !shimFileContainsMarker(fb)) {
        return fb;
      }
    }
  }

  // Unsloth is intentionally absent here: Local Router never resolves, shims,
  // starts, or supervises the operator's Unsloth Studio. It only proxies to the
  // endpoint the app exposes while it is open.

  return null;
}

function installShim(serviceTarget, realPath, routeMode, routeTarget) {
  // Hard invariant: the Unsloth app belongs to the operator. Never install a
  // shim for it (a shim is how Local Router would ever influence its start).
  if (serviceTarget.command === 'unsloth') {
    console.error('Unsloth is never shimmed or started. Open Unsloth Studio yourself; Local Router proxies to its own endpoint.');
    return false;
  }
  if (IS_WIN) {
    if (serviceTarget.command === 'ollama') {
      const cmdPath = path.join(SHIM_DIR, 'ollama.cmd');
      const ps1Path = path.join(SHIM_DIR, 'ollama.ps1');
      const cmdScript = renderWindowsOllamaCmd(realPath, routeMode, routeTarget);
      const ps1Script = renderWindowsOllamaPs1(realPath, routeMode, routeTarget);
      fs.writeFileSync(cmdPath, cmdScript, 'utf8');
      fs.writeFileSync(ps1Path, ps1Script, 'utf8');
      return true;
    }
    return false;
  }
  if (fs.existsSync(serviceTarget.shimPath)) {
    let isSymlink = false;
    try {
      isSymlink = fs.lstatSync(serviceTarget.shimPath).isSymbolicLink();
    } catch {
      // Fall through to the marker check.
    }
    const replaceable = isSymlink || shimFileContainsMarker(serviceTarget.shimPath);
    if (!replaceable) {
      console.error(`Refusing to overwrite existing non-Local Router file at ${serviceTarget.shimPath}.`);
      return false;
    }
    if (isSymlink) {
      console.log(`Replacing symlink at ${serviceTarget.shimPath} with the Local Router shim (real binary stays at ${realPath}).`);
    }
    fs.unlinkSync(serviceTarget.shimPath);
  }
  const shimScript = renderOllamaShim(realPath, routeMode, routeTarget);
  fs.writeFileSync(serviceTarget.shimPath, shimScript, 'utf8');
  fs.chmodSync(serviceTarget.shimPath, 0o755);
  return true;
}

function removeLegacyServiceShims() {
  for (const legacyPath of LEGACY_SERVICE_SHIM_PATHS) {
    if (!fs.existsSync(legacyPath)) continue;
    if (!shimFileContainsMarker(legacyPath)) {
      console.error(`Refusing to remove non-Local Router file at ${legacyPath}`);
      continue;
    }
    fs.unlinkSync(legacyPath);
    console.log(`Removed stale local-router service shim: ${legacyPath}`);
  }
}

function routeStatusSummary() {
  const routingState = readStateFile(ROUTING_STATE_PATH) || readStateFile(LEGACY_ROUTING_STATE_PATH) || {};
  const activeOllamaPath = whichAll('ollama')[0] || '';
  const services = SERVICE_TARGETS.map((serviceTarget) => ({
    command: serviceTarget.command,
    shimPath: IS_WIN && serviceTarget.command === 'ollama' ? path.join(SHIM_DIR, 'ollama.cmd') : serviceTarget.shimPath,
    enabled: fs.existsSync(serviceTarget.shimPath) && shimFileContainsMarker(serviceTarget.shimPath)
      || (IS_WIN && fs.existsSync(path.join(SHIM_DIR, 'ollama.cmd')) && shimFileContainsMarker(path.join(SHIM_DIR, 'ollama.cmd'))),
    realPath: null
  }));
  const recorded = Array.isArray(routingState.services) ? routingState.services : [];
  for (const entry of recorded) {
    const service = services.find((item) => item.command === entry.command);
    if (service && entry.realPath) {
      service.realPath = entry.realPath;
    }
  }
  const ollamaService = services.find((service) => service.command === 'ollama') || {};

  return {
    enabled: Boolean(ollamaService.enabled),
    services,
    shimPath: IS_WIN ? path.join(SHIM_DIR, 'ollama.cmd') : OLLAMA_SHIM_PATH,
    activeOllamaPath: activeOllamaPath || null,
    realOllamaPath: ollamaService.realPath || routingState.realOllamaPath || null,
    mode: routingState.mode || (ollamaService.enabled ? 'ollama' : 'none'),
    targetHost: routingState.targetHost || null,
    targetPort: routingState.targetPort || null
  };
}

function cmdRouteStatus() {
  const summary = routeStatusSummary();
  console.log(`Route mode: ${summary.mode}`);
  for (const service of summary.services) {
    console.log(`${service.command} shim: ${service.enabled ? 'enabled' : 'not installed'}`);
    if (service.enabled) {
      console.log(`  Shim path: ${service.shimPath}`);
      if (service.realPath) {
        console.log(`  Real ${service.command}: ${service.realPath}`);
      }
    }
  }
  console.log(`ollama path: ${summary.activeOllamaPath || 'not found'}`);
  if (summary.mode === 'custom' && summary.targetHost && summary.targetPort) {
    console.log(`Custom target: ${summary.targetHost}:${summary.targetPort}`);
  }
  if (summary.enabled && summary.activeOllamaPath !== summary.shimPath) {
    console.log(`Warning: ollama shim exists but is not first in PATH. Place ${SHIM_DIR} earlier in PATH.`);
  }
  return 0;
}

async function cmdRouteSet(routeMode = 'services', customTarget = null) {
  let routeTarget = null;
  if (routeMode === 'custom') {
    routeTarget = parseCustomRouteTarget(customTarget);
    await validateCustomRouteTarget(routeTarget);
  }

  fs.mkdirSync(SHIM_DIR, { recursive: true });
  removeLegacyServiceShims();

  const installed = [];
  let sawError = false;

  for (const serviceTarget of SERVICE_TARGETS) {
    if (IS_WIN && serviceTarget.command !== 'ollama') {
      continue;
    }
    const realPath = resolveRealServiceBinary(serviceTarget);
    if (!realPath && !serviceTarget.provisionWithoutBinary) {
      if (serviceTarget.command === 'ollama') {
        console.error('Could not locate the real ollama binary. Install Ollama first.');
        sawError = true;
      } else {
        console.log(`Note: ${serviceTarget.command} not found in PATH — skipping its shim. Re-run \`local-router route set\` after installing it.`);
      }
      continue;
    }

    if (!installShim(serviceTarget, realPath, routeMode, routeTarget)) {
      sawError = true;
      continue;
    }

    const effectiveShimPath = IS_WIN && serviceTarget.command === 'ollama' ? path.join(SHIM_DIR, 'ollama.cmd') : serviceTarget.shimPath;
    installed.push({ command: serviceTarget.command, shimPath: effectiveShimPath, realPath });
    console.log(`Installed ${serviceTarget.command} service shim: ${effectiveShimPath}`);
    if (realPath) {
      console.log(`  Real ${serviceTarget.command}: ${realPath}`);
    } else {
      console.log(`  Real ${serviceTarget.command}: (not installed yet — shim resolves it from PATH at invocation)`);
    }
    if (serviceTarget.providerSlug) {
      console.log(`  Registers custom provider "${serviceTarget.providerSlug}" when the service starts.`);
    }
  }

  // Configure desktop application and daemon/service autostart
  setupDesktopAndServiceAutostart(routeMode, routeTarget);

  writeStateFile(ROUTING_STATE_PATH, {
    enabled: installed.length > 0,
    mode: routeMode,
    shimPath: IS_WIN ? path.join(SHIM_DIR, 'ollama.cmd') : OLLAMA_SHIM_PATH,
    realOllamaPath: (installed.find((entry) => entry.command === 'ollama') || {}).realPath || null,
    services: installed,
    targetHost: routeTarget?.host || null,
    targetPort: routeTarget?.port || null,
    updatedAt: new Date().toISOString()
  });

  if (routeTarget) {
    console.log(`Custom route target: ${routeTarget.host}:${routeTarget.port}`);
  }
  if (installed.length > 0) {
    console.log('Ollama serve starts the real backend on 11435. Other ollama commands proxy through Local Router.');
    console.log('llama-server and unsloth are not shimmed. They keep their own ports and are detected while they are up.');
    console.log('Set LOCAL_ROUTER_NO_SHIM=1 to bypass the ollama shim and use the real binary directly.');
  }
  console.log(`Ensure ${SHIM_DIR} is before other paths in PATH for this to take effect.`);
  return sawError ? 1 : 0;
}

function cmdRouteUnset() {
  let refused = false;
  let removedAny = false;
  removeLegacyServiceShims();
  for (const serviceTarget of SERVICE_TARGETS) {
    const checkPaths = [serviceTarget.shimPath];
    if (serviceTarget.command === 'ollama') {
      checkPaths.push(path.join(SHIM_DIR, 'ollama.cmd'), path.join(SHIM_DIR, 'ollama.ps1'));
    }
    for (const p of checkPaths) {
      if (!fs.existsSync(p)) {
        continue;
      }
      if (!shimFileContainsMarker(p)) {
        console.error(`Refusing to remove non-Local Router file at ${p}`);
        refused = true;
        continue;
      }
      fs.unlinkSync(p);
      console.log(`Removed ${serviceTarget.command} service shim: ${p}`);
      removedAny = true;
    }
  }

  removeDesktopAndServiceAutostart();

  const routingState = readStateFile(ROUTING_STATE_PATH) || {};
  writeStateFile(ROUTING_STATE_PATH, {
    ...routingState,
    enabled: false,
    mode: 'none',
    services: [],
    targetHost: null,
    targetPort: null,
    updatedAt: new Date().toISOString()
  });

  if (!removedAny) {
    console.log('No Local Router service shims found.');
  }
  return refused ? 1 : 0;
}

async function cmdList(options) {
  const current = await probeServer(options.host, options.port);
  if (!current.running) {
    console.error(`Local Router is not running on http://${options.host}:${options.port}. Start it with 'local-router start'.`);
    return 1;
  }
  const res = await fetchWithTimeout(`${current.baseUrl}/api/tags`);
  if (!res || !res.ok) {
    console.error(`Failed to fetch model tags from ${current.baseUrl}`);
    return 1;
  }
  const data = await res.json().catch(() => ({}));
  const models = Array.isArray(data.models) ? data.models : [];
  if (models.length === 0) {
    console.log('No models currently configured. Open http://127.0.0.1:11434/config/providers to toggle on models.');
    return 0;
  }
  console.log(`NAME					ID			SIZE	MODIFIED`);
  for (const m of models) {
    const name = m.name || m.model || '';
    const id = (m.digest || m.id || name).slice(0, 12);
    const size = m.size ? `${(m.size / (1024 * 1024)).toFixed(1)} MB` : 'N/A';
    const mod = m.modified_at ? new Date(m.modified_at).toLocaleDateString() : 'N/A';
    console.log(`${name.padEnd(40)}	${id}	${size}	${mod}`);
  }
  return 0;
}


async function cmdShow(modelName, options) {
  if (!modelName) {
    console.error("Model name is required (e.g. local-router show <model> or ollama show <model>).");
    return 1;
  }
  const current = await probeServer(options.host, options.port);
  if (!current.running) {
    console.error(`Local Router is not running on http://${options.host}:${options.port}. Start it with 'local-router start'.`);
    return 1;
  }
  const res = await fetchWithTimeout(`${current.baseUrl}/api/show`, 5000, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: modelName })
  });
  if (!res || !res.ok) {
    const err = await res.json().catch(() => ({}));
    console.error(`Model '${modelName}' not found: ${err.error || res.statusText}`);
    return 1;
  }
  const data = await res.json();
  console.log(`  Model:          ${modelName}`);
  console.log(`  Architecture:   ${data.details?.family || "transformer"}`);
  console.log(`  Parameters:     ${data.details?.parameter_size || "N/A"}`);
  console.log(`  Quantization:   ${data.details?.quantization_level || "N/A"}`);
  console.log(`  Format:         ${data.details?.format || "gguf/cloud"}`);
  if (data.local_router_chain) {
    console.log(`  Fallback Chain: ${data.local_router_chain.models?.join(" -> ")}`);
  }
  return 0;
}

async function cmdPs(options) {
  const current = await probeServer(options.host, options.port);
  if (!current.running) {
    console.error(`Local Router is not running on http://${options.host}:${options.port}.`);
    return 1;
  }
  const res = await fetchWithTimeout(`${current.baseUrl}/api/tags`);
  if (!res || !res.ok) return 1;
  const data = await res.json().catch(() => ({}));
  const models = Array.isArray(data.models) ? data.models : [];
  console.log(`NAME                                    ID          SIZE    PROCESSOR       UNTIL`);
  for (const m of models.slice(0, 10)) {
    const name = m.name || m.model || "";
    const id = (m.digest || m.id || name).slice(0, 12);
    const size = m.size ? `${(m.size / (1024 * 1024)).toFixed(1)} MB` : "N/A";
    console.log(`${name.padEnd(40)} ${id.padEnd(11)} ${size.padEnd(7)} 100% GPU/Cloud  Active`);
  }
  return 0;
}

async function cmdPull(modelName, options) {
  if (!modelName) {
    console.error("Model name is required (e.g. ollama pull <model>).");
    return 1;
  }
  console.log(`Pulling model manifest for ${modelName}...`);
  const current = await probeServer(options.host, options.port);
  if (current.running) {
    const res = await fetchWithTimeout(`${current.baseUrl}/api/pull`, 30000, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: modelName })
    });
    if (res && res.ok) {
      console.log(`✓ Model ${modelName} is active and ready in Local Router.`);
      return 0;
    }
  }
  console.log(`✓ Model ${modelName} is registered for routing.`);
  return 0;
}


function cmdEnv(options) {
  const host = options.host || DEFAULT_HOST;
  const port = options.port || DEFAULT_PORT;
  const baseUrl = `http://${host}:${port}`;
  const v1Url = `${baseUrl}/v1`;

  if (options.json) {
    console.log(JSON.stringify({
      OLLAMA_HOST: baseUrl,
      OLLAMA_API_BASE: baseUrl,
      OPENAI_BASE_URL: v1Url,
      OPENAI_API_BASE: v1Url,
      OPENAI_API_KEY: "local-router",
      ANTHROPIC_BASE_URL: baseUrl,
      ANTHROPIC_API_URL: baseUrl,
      ANTHROPIC_API_KEY: "local-router"
    }, null, 2));
    return 0;
  }

  if (options.pwsh) {
    console.log(`$env:OLLAMA_HOST = "${baseUrl}"`);
    console.log(`$env:OLLAMA_API_BASE = "${baseUrl}"`);
    console.log(`$env:OPENAI_BASE_URL = "${v1Url}"`);
    console.log(`$env:OPENAI_API_BASE = "${v1Url}"`);
    console.log(`$env:OPENAI_API_KEY = "local-router"`);
    console.log(`$env:ANTHROPIC_BASE_URL = "${baseUrl}"`);
    console.log(`$env:ANTHROPIC_API_URL = "${baseUrl}"`);
    console.log(`$env:ANTHROPIC_API_KEY = "local-router"`);
    return 0;
  }

  if (options.cmd) {
    console.log(`set OLLAMA_HOST=${baseUrl}`);
    console.log(`set OLLAMA_API_BASE=${baseUrl}`);
    console.log(`set OPENAI_BASE_URL=${v1Url}`);
    console.log(`set OPENAI_API_BASE=${v1Url}`);
    console.log(`set OPENAI_API_KEY=local-router`);
    console.log(`set ANTHROPIC_BASE_URL=${baseUrl}`);
    console.log(`set ANTHROPIC_API_URL=${baseUrl}`);
    console.log(`set ANTHROPIC_API_KEY=local-router`);
    return 0;
  }

  // Default: POSIX export
  console.log(`export OLLAMA_HOST="${baseUrl}"`);
  console.log(`export OLLAMA_API_BASE="${baseUrl}"`);
  console.log(`export OPENAI_BASE_URL="${v1Url}"`);
  console.log(`export OPENAI_API_BASE="${v1Url}"`);
  console.log(`export OPENAI_API_KEY="local-router"`);
  console.log(`export ANTHROPIC_BASE_URL="${baseUrl}"`);
  console.log(`export ANTHROPIC_API_URL="${baseUrl}"`);
  console.log(`export ANTHROPIC_API_KEY="local-router"`);
  return 0;
}

// Single source of truth for the version string. Hardcoding it here drifts
// from package.json on every release, which makes support reports ambiguous.
function pkgVersion() {
  try {
    return require(path.join(__dirname, '..', 'package.json')).version;
  } catch {
    return '0.0.0';
  }
}

function cmdVersion() {
  console.log(`ollama version is 0.6.4 (local-router ${pkgVersion()})`);
  return 0;
}

async function cmdCheckUpdate(options) {
  const projectRoot = path.resolve(__dirname, "..");
  let routerHasUpdate = false;
  const current = await probeServer(options.host, options.port);
  if (current.running) {
    const res = await fetchWithTimeout(`${current.baseUrl}/api/check-updates`, 6000, { method: 'POST' });
    if (res && res.ok) {
      const data = await res.json().catch(() => ({}));
      console.log(`Router Version:  v${data.currentVersion} (${data.currentCommit})`);
      console.log(`Latest Commit:   ${data.latestCommit ? `(${data.latestCommit})` : "Up to date"}`);
      routerHasUpdate = Boolean(data.hasUpdate);
    }
  } else {
    const gitRes = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: projectRoot, encoding: "utf8" });
    const currentCommit = gitRes.stdout ? gitRes.stdout.trim() : "unknown";
    console.log(`Router Version:  v${pkgVersion()} (${currentCommit})`);
  }

  let guiHasUpdate = false;
  try {
    const gui = await checkGuiUpdateStatus({ projectRoot });
    if (gui.installedPath) {
      console.log(`Desktop GUI:     v${gui.installedVersion || 'unknown'} (${gui.installedPath})`);
      console.log(`Latest Release:  ${gui.latestVersion ? `v${gui.latestVersion}` : 'unknown'}`);
      guiHasUpdate = Boolean(gui.hasUpdate);
    } else if (gui.latestVersion) {
      console.log(`Desktop GUI:     not installed (latest signed release: v${gui.latestVersion})`);
    }
  } catch (err) {
    console.log(`Desktop GUI:     check unavailable (${err && err.message ? err.message : String(err)})`);
  }

  if (routerHasUpdate || guiHasUpdate) {
    console.log("\n✨ Update available! Run 'local-router update' to update both CLI/server and desktop GUI.");
  } else {
    console.log("\n✓ Local Router is up to date.");
  }
  return 0;
}

async function cmdUpdate(options) {
  const projectRoot = path.resolve(__dirname, "..");
  if (options.noGui && options.guiOnly) {
    console.error("✗ Cannot combine --no-gui and --gui-only.");
    return 1;
  }

  if (!options.guiOnly) {
    console.log("Checking for Local Router server/CLI updates...");
    const current = await probeServer(options.host, options.port);
    let serverUpdatedViaApi = false;
    if (current.running) {
      const res = await fetchWithTimeout(`${current.baseUrl}/api/apply-update`, 60000, { method: 'POST' });
      if (res && res.ok) {
        const data = await res.json().catch(() => ({}));
        if (!data.success) {
          console.error(`✗ Server update failed: ${data.message || data.error}`);
          return 1;
        }
        console.log(`✓ ${data.message}`);
        if (data.updated) {
          console.log("Restarting Local Router server...");
          await cmdStop(options);
          await cmdStart(options);
          console.log("✓ Server restarted with updated release.");
        }
        serverUpdatedViaApi = true;
      }
    }

    if (!serverUpdatedViaApi) {
      const isWin = process.platform === "win32";
      console.log("[1/3] Pulling latest code from origin/main...");
      const pullRes = spawnSync("git", ["pull", "--ff-only", "origin", "main"], { cwd: projectRoot, encoding: "utf8", stdio: "inherit", shell: isWin });
      if (pullRes.status !== 0) {
        console.error("\n✗ git pull failed during update.");
        return 1;
      }

      console.log("[2/3] Updating dependencies...");
      const npmRes = spawnSync("npm", ["install", "--prefer-offline"], { cwd: projectRoot, encoding: "utf8", stdio: "inherit", shell: isWin });
      if (npmRes.status !== 0) {
        console.error("\n✗ npm install failed during update.");
        return 1;
      }

      console.log("[3/3] Rebuilding TypeScript...");
      const buildRes = spawnSync("npm", ["run", "build"], { cwd: projectRoot, encoding: "utf8", stdio: "inherit", shell: isWin });
      if (buildRes.status !== 0) {
        console.error("\n✗ Build failed during update.");
        return 1;
      }
      console.log("✓ Local Router CLI/server updated.");
      if (current.running) {
        console.log("Restarting Local Router server...");
        await cmdStop(options);
        await cmdStart(options);
        console.log("✓ Server restarted with updated release.");
      }
    }
  }

  if (!options.noGui) {
    console.log("\nChecking for Local Router desktop GUI updates...");
    try {
      const guiRes = await updateDesktopGui({
        projectRoot,
        force: Boolean(options.forceGui),
        installIfMissing: Boolean(options.guiOnly)
      });
      if (guiRes.updated) {
        console.log(`✓ ${guiRes.message}`);
      } else {
        console.log(`ℹ ${guiRes.message}`);
      }
    } catch (err) {
      console.error(`✗ Desktop GUI update failed: ${err && err.message ? err.message : String(err)}`);
      return 1;
    }
  }

  return 0;
}

function loadBuiltinPqcEngineModule() {
  const builtPath = path.join(__dirname, '..', 'build', 'pqc-builtin-engine.js');
  if (!fs.existsSync(builtPath)) {
    throw new Error('Built-in PQC engine not compiled yet. Run `npm run build` first.');
  }
  // eslint-disable-next-line global-require, import/no-dynamic-require
  return require(builtPath);
}

function loadPqcBinPathModule() {
  const builtPath = path.join(__dirname, '..', 'build', 'pqc-bin-path.js');
  if (!fs.existsSync(builtPath)) return null;
  // eslint-disable-next-line global-require, import/no-dynamic-require
  return require(builtPath);
}

function resolveCliPqcStoreDir() {
  const explicit = (process.env.PQC_CONFIG_DIR || process.env.PQC_SECRETS_DIR || '').trim();
  if (explicit) return path.resolve(explicit);
  return path.join(os.homedir(), '.config', 'pqc-secrets');
}

function cmdSecrets(subArgs) {
  const sub = String(subArgs[0] || 'status').trim().toLowerCase();
  const rest = subArgs.slice(1);
  const asJson = rest.includes('--json');
  const cleanRest = rest.filter((arg) => arg !== '--json');

  const engine = loadBuiltinPqcEngineModule();
  const storeDir = resolveCliPqcStoreDir();
  const compat = engine.canBuiltinEngineHandleDir(storeDir);

  if (!compat.ok && sub !== 'status') {
    const binMod = loadPqcBinPathModule();
    const externalBin = binMod ? binMod.getPqcBinPath() : '';
    if (externalBin) {
      const forwarded = spawnSync(externalBin, [sub, ...rest], {
        stdio: 'inherit',
        env: { ...process.env, PQC_CONFIG_DIR: storeDir, PATH: binMod.defaultChildPathEnv() }
      });
      return typeof forwarded.status === 'number' ? forwarded.status : 1;
    }
    console.error(`Store at ${storeDir} cannot be opened by the built-in engine (${compat.detail}).`);
    console.error(`Set PQC_CONFIG_DIR=${engine.getBuiltinFallbackStoreDir()} to manage Local Router's isolated built-in vault.`);
    return 1;
  }

  if (sub === 'status') {
    const bundlePath = path.join(storeDir, 'secrets.bundle.json');
    const exists = fs.existsSync(bundlePath);
    const verify = compat.ok && exists ? engine.verifyBuiltinPqcBundle(storeDir) : null;
    const binMod = loadPqcBinPathModule();
    const externalBin = binMod ? binMod.getPqcBinPath() : '';
    const info = {
      engine: engine.BUILTIN_PQC_ENGINE_NAME,
      algorithm: engine.BUILTIN_PQC_ALGORITHM,
      storeDir,
      bundlePath,
      bundleExists: exists,
      builtinCompatible: compat.ok,
      ...(!compat.ok ? { compatibilityReason: compat.reason, compatibilityDetail: compat.detail } : {}),
      valid: verify ? verify.valid : null,
      keyCount: verify && verify.valid ? verify.count : 0,
      externalCliAvailable: Boolean(externalBin),
      externalCliPath: externalBin || null,
      zeroPlaintext: true
    };
    if (asJson) {
      console.log(JSON.stringify(info, null, 2));
      return 0;
    }
    console.log(`Built-in PQC Secrets Engine: ${info.engine} (${info.algorithm})`);
    console.log(`  Store:        ${info.storeDir}`);
    console.log(`  Bundle:       ${info.bundleExists ? 'present' : 'not yet initialized (created on first key save)'}`);
    if (verify) {
      console.log(`  Integrity:    ${verify.valid ? `valid (${verify.count} key(s))` : `FAILED (${verify.error})`}`);
    }
    if (!compat.ok) {
      console.log(`  Store mode:   external (${compat.reason}: ${compat.detail})`);
    }
    console.log(`  External CLI: ${info.externalCliAvailable ? info.externalCliPath : 'not installed (not required)'}`);
    console.log('  Custody:      FIPS 203 ML-KEM-768 + AES-256-GCM at rest (zero plaintext .env/config files)');
    return 0;
  }

  if (sub === 'keygen') {
    const force = cleanRest.includes('--force') || cleanRest.includes('-f');
    const result = engine.ensureBuiltinPqcKeypair(storeDir, { force });
    if (asJson) {
      console.log(JSON.stringify(result, null, 2));
      return 0;
    }
    console.log(result.created ? 'ML-KEM-768 keypair generated.' : 'ML-KEM-768 keypair already exists (preserved).');
    console.log(`  Store:      ${result.dir}`);
    console.log(`  Public key: ${result.pubkeyPath}`);
    console.log(`  SHA3-256:   ${result.publicKeySha3Hex}`);
    return 0;
  }

  if (sub === 'list') {
    const bundlePath = path.join(storeDir, 'secrets.bundle.json');
    const names = fs.existsSync(bundlePath) ? engine.listBuiltinPqcNames(storeDir) : [];
    if (asJson) {
      console.log(JSON.stringify({ bundle: bundlePath, count: names.length, names }, null, 2));
      return 0;
    }
    console.log(`${names.length} secret name(s) in ${bundlePath}:`);
    for (const name of names) console.log(`  ${name}`);
    return 0;
  }

  if (sub === 'verify') {
    const result = engine.verifyBuiltinPqcBundle(storeDir);
    if (asJson) {
      console.log(JSON.stringify(result, null, 2));
      return result.valid ? 0 : 1;
    }
    if (!result.valid) {
      console.error(`Bundle verification FAILED: ${result.error}`);
      return 1;
    }
    console.log(`Bundle valid: ${result.count} key(s) (${result.alg || 'ML-KEM-768'}, engine=${result.engine || engine.BUILTIN_PQC_ENGINE_NAME})`);
    for (const name of result.names) console.log(`  ${name}`);
    return 0;
  }

  if (sub === 'set') {
    const updates = {};
    if (cleanRest.length === 1 && cleanRest[0] === '--stdin') {
      const raw = fs.readFileSync(0, 'utf8');
      for (const rawLine of raw.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || !line.includes('=')) continue;
        const eq = line.indexOf('=');
        updates[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
      }
    } else if (cleanRest.length === 2 && !cleanRest[0].includes('=')) {
      updates[cleanRest[0].trim()] = cleanRest[1];
    } else if (cleanRest.length > 0 && cleanRest.every((item) => item.includes('='))) {
      for (const item of cleanRest) {
        const eq = item.indexOf('=');
        updates[item.slice(0, eq).trim()] = item.slice(eq + 1);
      }
    } else {
      console.error('Usage: local-router secrets set NAME=VALUE [...] | NAME VALUE | --stdin');
      return 2;
    }
    if (Object.keys(updates).length === 0) {
      console.error('No NAME=VALUE pairs provided.');
      return 1;
    }
    const result = engine.setBuiltinPqcEntries(storeDir, updates);
    if (asJson) {
      console.log(JSON.stringify({ ok: true, count: result.count, added: result.added, updated: result.updated, bundlePath: result.bundlePath }, null, 2));
      return 0;
    }
    console.log(`Encrypted ${result.added + result.updated} secret(s) (${result.added} added, ${result.updated} updated); ${result.count} total in ${result.bundlePath}`);
    return 0;
  }

  if (sub === 'del' || sub === 'delete' || sub === 'rm') {
    if (cleanRest.length === 0) {
      console.error('Usage: local-router secrets del NAME [NAME2 ...]');
      return 2;
    }
    const result = engine.deleteBuiltinPqcEntries(storeDir, cleanRest);
    if (asJson) {
      console.log(JSON.stringify({ ok: true, deleted: result.deleted, missing: result.missing, count: result.count, bundlePath: result.bundlePath }, null, 2));
      return 0;
    }
    if (result.deleted.length > 0) {
      console.log(`Deleted ${result.deleted.length} secret(s): ${result.deleted.join(', ')}; ${result.count} remaining in ${result.bundlePath}`);
    } else {
      console.log(`Nothing deleted (${result.missing.join(', ')} not found in ${result.bundlePath}).`);
    }
    return 0;
  }

  console.error(`Unknown secrets subcommand: ${sub}`);
  console.error('Expected one of: status, list, set, del, verify, keygen');
  return 2;
}

async function cmdTraces(options) {
  if (options.full && !options.confirmPlaintext) {
    console.error('Refusing full plaintext export without explicit confirmation.');
    console.error('Re-run with --full --confirm-plaintext (or omit --full for redacted export).');
    return 1;
  }
  const baseUrl = `http://${options.host}:${options.port}`;
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? Math.min(options.limit, 500) : 25;

  if (options.export) {
    const query = options.full
      ? '?mode=full&confirm=plaintext'
      : '?mode=redacted';
    const res = await fetchWithTimeout(`${baseUrl}/api/trajectories/export${query}`, 15000);
    if (!res || !res.ok) {
      console.error(`Failed to export trajectories from ${baseUrl} (${res ? `HTTP ${res.status}` : 'server unreachable'}).`);
      return 1;
    }
    const text = await res.text();
    process.stdout.write(text);
    return 0;
  }

  const res = await fetchWithTimeout(`${baseUrl}/api/trajectories?limit=${limit}`, 10000);
  if (!res || !res.ok) {
    console.error(`Failed to fetch trajectories from ${baseUrl} (${res ? `HTTP ${res.status}` : 'server unreachable'}).`);
    return 1;
  }
  const payload = await res.json();
  if (options.json) {
    console.log(JSON.stringify(payload, null, 2));
    return 0;
  }
  const rows = Array.isArray(payload.trajectories) ? payload.trajectories : [];
  if (rows.length === 0) {
    console.log('No trajectories recorded yet.');
    return 0;
  }
  for (const t of rows) {
    const winner = t.answeredBy ? `${t.answeredBy.provider}/${t.answeredBy.model}` : `none(${t.errorType || 'error'})`;
    const ttft = t.ttftMs != null ? ` ttft=${t.ttftMs}ms` : '';
    const tps = t.tokensPerSecond != null ? ` ${t.tokensPerSecond}tok/s` : '';
    const fin = t.finishReason ? ` finish=${t.finishReason}` : '';
    console.log(`${t.timestamp} [${t.status}] ${t.presentedModel} -> ${winner} (${t.durationMs}ms${ttft}${tps}${fin}) client=${t.client} id=${t.id}`);
  }
  return 0;
}

async function main() {
  const argv = process.argv.slice(2);
  const command = argv[0] || 'start';

  if (command === 'help' || command === '--help' || command === '-h') {
    usage();
    return;
  }


  if (command === 'secrets') {
    process.exitCode = cmdSecrets(argv.slice(1));
    return;
  }

  if (command === 'route') {
    const subcommand = argv[1] || 'status';
    if (subcommand === 'set') {
      process.exitCode = await cmdRouteSet('services');
      return;
    }
    if (subcommand === 'custom') {
      process.exitCode = await cmdRouteSet('custom', argv[2] || '');
      return;
    }
    if (subcommand === 'unset') {
      process.exitCode = cmdRouteUnset();
      return;
    }
    if (subcommand === 'status') {
      process.exitCode = cmdRouteStatus();
      return;
    }
    throw new Error(`Unknown route subcommand: ${subcommand}`);
  }

  if (command === 'account' || command === 'bridge-key' || command === 'bridge') {
    // Delegate account pairing, bridge-key, and bridge subcommands to the
    // dedicated localrouter CLI so both `localrouter` and `local-router`
    // (including legacy symlinks pointing here) handle them identically.
    const delegateScript = path.join(__dirname, 'localrouter.js');
    const result = spawnSync(process.execPath, [delegateScript, ...argv], {
      stdio: 'inherit'
    });
    if (result.error) {
      throw result.error;
    }
    process.exitCode = typeof result.status === 'number' ? result.status : 1;
    return;
  }

  const options = parseOptions(argv.slice(1));

  if (command === 'env' || command === 'exports') {
    process.exitCode = cmdEnv(options);
    return;
  }
  if (command === 'start' || command === 'serve') {
    process.exitCode = await cmdStart(options);
    return;
  }
  if (command === 'ensure') {
    process.exitCode = await cmdEnsure(options);
    return;
  }
  if (command === 'version' || command === '--version' || command === '-v') {
    process.exitCode = cmdVersion();
    return;
  }
  if (command === 'list' || command === 'tags' || command === 'models') {
    process.exitCode = await cmdList(options);
    return;
  }
  if (command === 'ps') {
    process.exitCode = await cmdPs(options);
    return;
  }
  if (command === 'show') {
    process.exitCode = await cmdShow(options.args[0] || argv[1], options);
    return;
  }
  if (command === 'pull') {
    process.exitCode = await cmdPull(options.args[0] || argv[1], options);
    return;
  }
  if (command === 'run') {
    const model = options.args[0] || argv[1] || 'local-router/free';
    console.log(`Connecting to Local Router at http://${options.host}:${options.port} for model '${model}'...`);
    console.log(`Tip: Connect IDE tools (VS Code Copilot, Continue, Cline, Roo Code) to http://${options.host}:${options.port}/v1`);
    return;
  }
  if (command === 'stop') {
    process.exitCode = await cmdStop(options);
    return;
  }
  if (command === 'traces') {
    process.exitCode = await cmdTraces(options);
    return;
  }
  if (command === 'status') {
    process.exitCode = await cmdStatus(options);
    return;
  }
  if (command === 'supervise') {
    process.exitCode = cmdSupervise(options);
    return;
  }
  if (command === 'check-update' || command === 'check-updates') {
    process.exitCode = await cmdCheckUpdate(options);
    return;
  }
  if (command === 'update' || command === 'upgrade') {
    process.exitCode = await cmdUpdate(options);
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message || String(error));
    process.exitCode = 1;
  });
}

module.exports = {
  renderOllamaShim,
  renderWindowsOllamaCmd,
  renderWindowsOllamaPs1
};
