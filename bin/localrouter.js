#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const client = require('./lib/localrouter-client');

// Read the version from package.json so the CLI, the server, and the release
// tag can never disagree.
const VERSION = (() => {
  try {
    return require(path.join(__dirname, '..', 'package.json')).version;
  } catch {
    return '0.0.0';
  }
})();

function usage() {
  console.log(`Local Router CLI (Ollama-compatible ergonomics)

Usage:
  localrouter serve [--port 11434] [--host 127.0.0.1]
  localrouter start|stop|status [--port 11434] [--host 127.0.0.1]
  localrouter supervise [--port 11434] [--host 127.0.0.1]
                                       Install or refresh the crash watchdog (macOS
                                       launchd). Instant restart on abnormal exit,
                                       15s throttle, 600s drift tick.
  localrouter list [--custom|--all] [--json]
  localrouter show <model> [--json]
  localrouter ps [--json]
  localrouter keys list [--json]
  localrouter keys set <provider> [--stdin|--env VAR]
  localrouter keys unset <provider> [--json]
  localrouter providers [--json]
  localrouter verify [--json]          Headless smoke checks (server, keys, catalog, fallback routes)
  localrouter embedding [--dimensions N] [--json]
                                       Verify the retrieval route end to end: chain readiness, a
                                       real embedding request, and which provider answered
  localrouter embedding-env [--shell posix|powershell|cmd|fish] [--dimensions N] [--json]
                                       Print the env vars that point ainish-rag at this router
  localrouter config [--open]          Print or open http://127.0.0.1:11434/config
  localrouter account status [--json]  Show PQC account pairing, binding hash, and active tier
  localrouter account pair --code <lrp_...> [--email <addr>] [--label <name>] [--control-plane <url>] [--json]
                                       Pair this running instance with your Google/Apple/Microsoft account on local-router.com
  localrouter account refresh [--json] Renew this machine's ML-DSA-65 entitlement lease
  localrouter account api-key [--generate|--rotate|--revoke] [--copy] [--raw] [--json]
                                       Manage your account-wide lrk_ API key for inference.local-router.com (auto-refreshes lease)
  localrouter account primary <device-id> [--json]
                                       Choose which paired machine serves inference.local-router.com for your lrk_ key
  localrouter account unpair [--json]  Remove this machine's local account lease
  localrouter bridge-key [--copy] [--raw] [--rotate] [--inject-pqc] [--json]
                                       Inspect, copy (zero-echo), rotate, or inject this machine's PQC bridge key into pqc-secrets
  localrouter bridge <status|start|stop|set-token|clear-token|copy-key> [--mode named-token|quick] [--token-stdin] [--json]
                                       Manage the packaged Cloudflared + PQC remote bridge and inspect hardware/app hashes
  localrouter agents <status|enable|disable|clean> [claude|codex|hermes|pi|all] [--model <id>] [--mode profile|global|shim|settings] [--set-default] [--json]
                                       Inspect, toggle, or clean Local Router CLI inference shimming per harness
  localrouter route <set|unset|status|custom ...>
  localrouter version

Headless / scripting:
  - Pass --json on any query command for machine-readable output
  - Exit 0 on success, 1 on usage/runtime error, 2 when server is not running
  - Environment: LOCAL_ROUTER_HOST, LOCAL_ROUTER_PORT

Compatibility:
  local-router remains the lifecycle daemon CLI; localrouter adds operator UX.
`);
}

function parseGlobalOptions(argv) {
  const options = {
    host: client.DEFAULT_HOST,
    port: client.DEFAULT_PORT,
    json: false,
    open: false,
    catalog: 'active',
    stdin: false,
    envVar: null,
    rest: []
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--json') {
      options.json = true;
      continue;
    }
    if (token === '--open') {
      options.open = true;
      continue;
    }
    if (token === '--stdin') {
      options.stdin = true;
      continue;
    }
    if (token === '--custom') {
      options.catalog = 'custom';
      continue;
    }
    if (token === '--all') {
      options.catalog = 'all';
      continue;
    }
    if (token === '--code' && i + 1 < argv.length) {
      options.code = argv[++i];
      continue;
    }
    if (token === '--email' && i + 1 < argv.length) {
      options.email = argv[++i];
      continue;
    }
    if (token === '--label' && i + 1 < argv.length) {
      options.label = argv[++i];
      continue;
    }
    if (token === '--control-plane' && i + 1 < argv.length) {
      options.controlPlaneUrl = argv[++i];
      continue;
    }
    if (token === '--copy') {
      options.copy = true;
      continue;
    }
    if (token === '--raw') {
      options.raw = true;
      continue;
    }
    if (token === '--rotate') {
      options.rotate = true;
      continue;
    }
    if (token === '--generate') {
      options.generate = true;
      continue;
    }
    if (token === '--revoke') {
      options.revoke = true;
      continue;
    }
    if (token === '--inject-pqc') {
      options.injectPqc = true;
      continue;
    }
    if (token === '--token-stdin') {
      options.tokenStdin = true;
      continue;
    }
    if (token === '--mode' && i + 1 < argv.length) {
      options.mode = argv[++i];
      continue;
    }
    if (token === '--set-default') {
      options.setDefault = true;
      continue;
    }
    if (token === '--no-set-default') {
      options.setDefault = false;
      continue;
    }
    if (token === '--model' && i + 1 < argv.length) {
      options.model = String(argv[++i] || '').trim();
      continue;
    }
    if (token === '--port') {
      options.port = Number.parseInt(argv[i + 1] || '', 10);
      i += 1;
      continue;
    }
    if (token === '--host') {
      options.host = String(argv[i + 1] || '').trim() || client.DEFAULT_HOST;
      i += 1;
      continue;
    }
    if (token === '--env') {
      options.envVar = String(argv[i + 1] || '').trim();
      i += 1;
      continue;
    }
    if (token === '--dimensions' || token === '--dim') {
      const parsed = Number.parseInt(argv[i + 1] || '', 10);
      if (Number.isInteger(parsed) && parsed > 0) options.dimensions = parsed;
      i += 1;
      continue;
    }
    if (token === '--route') {
      options.routeId = String(argv[i + 1] || '').trim();
      i += 1;
      continue;
    }
    if (token === '--input') {
      options.input = String(argv[i + 1] || '');
      i += 1;
      continue;
    }
    if (token === '--shell') {
      const requested = String(argv[i + 1] || '').trim().toLowerCase();
      if (['powershell', 'cmd', 'posix', 'fish', 'sh', 'bash'].includes(requested)) {
        options.shell = requested === 'sh' || requested === 'bash' ? 'posix' : requested;
      }
      i += 1;
      continue;
    }
    options.rest.push(token);
  }

  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new Error(`Invalid port: ${options.port}`);
  }

  return options;
}

function emitJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function emitOrJson(options, value, renderText) {
  if (options.json) {
    emitJson(value);
    return;
  }
  renderText(value);
}

function delegateLocalRouter(args) {
  const script = path.join(__dirname, 'local-router.js');
  const child = spawn(process.execPath, [script, ...args], {
    stdio: 'inherit',
    env: process.env
  });
  child.on('exit', (code) => process.exit(code ?? 0));
}

async function readSecretInput(options) {
  if (options.stdin) {
    return fs.readFileSync(0, 'utf8').trim();
  }
  if (options.envVar) {
    const value = process.env[options.envVar];
    if (!value || !String(value).trim()) {
      throw new Error(`Environment variable ${options.envVar} is empty or unset`);
    }
    return String(value).trim();
  }

  if (!process.stdin.isTTY) {
    return fs.readFileSync(0, 'utf8').trim();
  }

  throw new Error('No API key supplied. Use --stdin, --env VAR, or pipe the key on stdin.');
}

async function cmdList(options) {
  const probeResult = await client.probe(options.host, options.port);
  client.requireServer(probeResult);

  const payload = await client.fetchJson(
    `/api/provider-models?catalog=${encodeURIComponent(options.catalog)}`,
    {},
    options.host,
    options.port
  );

  const flat = (payload.data || []).flatMap((entry) => (
    (entry.models || []).map((model) => ({
      provider: entry.provider,
      id: model.id,
      upstream: model.model,
      contextLength: model.contextLength,
      outputTokens: model.outputTokens
    }))
  ));

  emitOrJson(options, { catalog: payload.catalog, models: flat, providers: payload.data }, (value) => {
    console.log(`Catalog: ${payload.catalog} (active source: ${payload.modelSource}, endpoint cache: ${payload.endpointCacheCount})`);
    for (const row of value.models) {
      console.log(`${row.provider}/${row.id}`);
    }
    console.log(`\n${value.models.length} model(s)`);
  });
}

async function cmdShow(modelName, options) {
  if (!modelName) {
    throw new Error('Model name required. Example: localrouter show zenmux-minimax-m3');
  }

  const probeResult = await client.probe(options.host, options.port);
  client.requireServer(probeResult);

  const show = await client.fetchJson('/api/show', {
    method: 'POST',
    body: { name: modelName }
  }, options.host, options.port);

  emitOrJson(options, show, (value) => {
    console.log(JSON.stringify(value, null, 2));
  });
}

async function cmdPs(options) {
  const probeResult = await client.probe(options.host, options.port);
  client.requireServer(probeResult);

  const payload = await client.fetchJson('/api/ps', {}, options.host, options.port);
  emitOrJson(options, payload, (value) => {
    const models = value.models || [];
    if (!models.length) {
      console.log('No running models');
      return;
    }
    for (const model of models) {
      console.log(model.name || model.model || JSON.stringify(model));
    }
  });
}

async function cmdKeysList(options) {
  const probeResult = await client.probe(options.host, options.port);
  client.requireServer(probeResult);

  const payload = await client.fetchJson('/api/provider-configs', {}, options.host, options.port);
  const rows = (payload.data || []).map((entry) => ({
    provider: entry.name,
    configured: entry.configured,
    source: entry.configuredSource,
    keyEnvVar: entry.keyEnvVar,
    defaultModel: entry.defaultModel || null
  }));

  emitOrJson(options, { providers: rows }, (value) => {
    for (const row of value.providers) {
      const mark = row.configured ? '✓' : '·';
      console.log(`${mark} ${row.provider.padEnd(20)} ${row.source.padEnd(8)} ${row.keyEnvVar}`);
    }
  });
}

async function cmdKeysSet(providerName, options) {
  if (!providerName) {
    throw new Error('Provider name required. Example: localrouter keys set zenmux --env ZENMUX_API_KEY');
  }

  const apiKey = await readSecretInput(options);
  const probeResult = await client.probe(options.host, options.port);
  client.requireServer(probeResult);

  const result = await client.fetchJson('/api/keys', {
    method: 'POST',
    body: { provider: providerName, apiKey }
  }, options.host, options.port);

  emitOrJson(options, result, () => {
    console.log(`Saved key for ${providerName} (${result.keyEnvVar})`);
  });
}

async function cmdKeysUnset(providerName, options) {
  if (!providerName) {
    throw new Error('Provider name required. Example: localrouter keys unset zenmux');
  }

  const probeResult = await client.probe(options.host, options.port);
  client.requireServer(probeResult);

  const result = await client.fetchJson(
    `/api/keys/${encodeURIComponent(providerName)}`,
    { method: 'DELETE' },
    options.host,
    options.port
  );

  emitOrJson(options, result, () => {
    console.log(`Removed key for ${providerName}`);
  });
}

async function cmdProviders(options) {
  return cmdKeysList(options);
}

async function cmdVerify(options) {
  const probeResult = await client.probe(options.host, options.port);
  if (!probeResult.running || probeResult.kind !== 'local-router') {
    const result = {
      ok: false,
      baseUrl: probeResult.baseUrl,
      error: 'Local Router is not running'
    };
    emitOrJson(options, result, () => console.error(result.error));
    return 2;
  }

  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });

  try {
    const version = await client.fetchJson('/api/version', {}, options.host, options.port);
    const versionLabel = typeof version === 'object' && version !== null
      ? (version.version || JSON.stringify(version))
      : String(version);
    add('version', true, versionLabel);
  } catch (error) {
    add('version', false, error.message);
  }

  try {
    const custom = await client.fetchJson('/api/provider-models?catalog=custom', {}, options.host, options.port);
    const count = (custom.data || []).reduce((sum, p) => sum + (p.models?.length || 0), 0);
    add('catalog-custom', count > 0, `${count} models`);
  } catch (error) {
    add('catalog-custom', false, error.message);
  }

  try {
    const all = await client.fetchJson('/api/provider-models?catalog=all', {}, options.host, options.port);
    const count = (all.data || []).reduce((sum, p) => sum + (p.models?.length || 0), 0);
    add('catalog-all', count > 0, `${count} models (cache ${all.endpointCacheCount})`);
  } catch (error) {
    add('catalog-all', false, error.message);
  }

  try {
    const fallbacks = await client.fetchJson('/api/fallback-models', {}, options.host, options.port);
    const count = (fallbacks.data || []).length;
    add('fallback-routes', count > 0, `${count} route(s)`);
  } catch (error) {
    add('fallback-routes', false, error.message);
  }

  const ok = checks.every((check) => check.ok);
  const result = { ok, baseUrl: probeResult.baseUrl, checks, configUrl: `${probeResult.baseUrl}/config` };
  emitOrJson(options, result, (value) => {
    console.log(`Verify ${value.ok ? 'PASSED' : 'FAILED'} — ${value.baseUrl}`);
    for (const check of value.checks) {
      console.log(`  [${check.ok ? 'ok' : 'fail'}] ${check.name}: ${check.detail}`);
    }
    console.log(`Config UI: ${value.configUrl}`);
  });

  return ok ? 0 : 1;
}

/**
 * `localrouter embedding` — verify the retrieval backend end to end.
 *
 * ainish-rag points at `local-router/fallback-embedding` and only ever sees a 200 or an error, so
 * a silent failover (or a silently degraded chain) is invisible to it. This probes the route the
 * way the tooling does and reports which provider actually answered, in an OpenAI-compatible
 * request that runs the same on PowerShell, a POSIX shell, WSL, macOS and Linux because it is
 * plain Node with no shell interpolation.
 */
async function cmdEmbedding(options) {
  const probeResult = await client.probe(options.host, options.port);
  if (!probeResult.running || probeResult.kind !== 'local-router') {
    emitOrJson(options, { ok: false, baseUrl: probeResult.baseUrl, error: 'Local Router is not running' },
      () => console.error('Local Router is not running'));
    return 2;
  }
  const baseUrl = probeResult.baseUrl;
  const routeId = options.routeId || 'local-router/fallback-embedding';
  const dims = Number.isFinite(options.dimensions) ? options.dimensions : undefined;

  const report = { ok: false, baseUrl, routeId, dimensions: dims || null, chain: [], probe: null, error: null };

  // 1. Chain composition + per-step readiness, so a degraded chain is visible before a query.
  try {
    const availability = await client.fetchJson(
      `/api/routing/availability?models=${encodeURIComponent(routeId)}`,
      {}, options.host, options.port
    );
    const row = (availability.data || [])[0];
    report.route = row || null;
  } catch (error) {
    report.error = `availability: ${error.message}`;
  }

  try {
    const routes = await client.fetchJson('/api/fallback-models', {}, options.host, options.port);
    const route = (routes.data || []).find((entry) => entry.routeId === 'fallback-embedding'
      || entry.id === 'local-router/fallback-embedding');
    if (route) {
      const disabled = new Set(route.disabledModels || []);
      for (const step of route.models || []) {
        const stepRow = await client.fetchJson(
          `/api/routing/availability?models=${encodeURIComponent(step)}`,
          {}, options.host, options.port
        ).catch(() => null);
        const status = (stepRow?.data || [])[0] || null;
        report.chain.push({
          step,
          enabled: !disabled.has(step),
          status: status?.status || 'unknown',
          provider: status?.provider || null
        });
      }
    }
  } catch (error) {
    report.error = report.error ? `${report.error}; chain: ${error.message}` : `chain: ${error.message}`;
  }

  // 2. A real embedding round trip at the caller's pinned width. `dimensions` matters: the index
  //    was built at one width, and a provider returning another is rejected on purpose.
  try {
    const startedAt = Date.now();
    const response = await client.fetchRaw('/v1/embeddings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: routeId, input: options.input || 'local-router embedding probe', ...(dims ? { dimensions: dims } : {}) })
    }, options.host, options.port);
    const durationMs = Date.now() - startedAt;
    const body = await response.json().catch(() => null);
    report.probe = {
      status: response.status,
      durationMs,
      ok: response.ok,
      provider: response.headers.get('x-local-router-embedding-provider'),
      model: response.headers.get('x-local-router-embedding-model'),
      failedAttempts: response.headers.get('x-local-router-embedding-attempts'),
      width: body?.data?.[0]?.embedding?.length ?? null,
      vectors: Array.isArray(body?.data) ? body.data.length : null,
      error: response.ok ? null : (body?.error || body || null)
    };
    report.ok = response.ok;
  } catch (error) {
    report.error = report.error ? `${report.error}; probe: ${error.message}` : `probe: ${error.message}`;
  }

  emitOrJson(options, report, (value) => {
    console.log(`Embedding route ${value.routeId} — ${value.baseUrl}`);
    if (value.route) {
      console.log(`  route status: ${value.route.status} (${value.route.readySteps ?? '?'}/${value.route.steps ?? '?'} steps ready)`);
    }
    if (value.chain.length > 0) {
      console.log('  chain (tried in order):');
      for (const step of value.chain) {
        const mark = step.enabled ? ' ' : 'x';
        console.log(`    [${mark}] ${step.step}  ${step.status}`);
      }
    }
    const probe = value.probe;
    if (probe) {
      if (probe.ok) {
        console.log(`  probe: ${probe.status} in ${probe.durationMs}ms — ${probe.vectors} vector(s), width ${probe.width}`);
        console.log(`  answered by: ${probe.provider || 'unknown'} (${probe.model || '?'})`);
        if (probe.failedAttempts) console.log(`  failed before it: ${probe.failedAttempts}`);
      } else {
        console.log(`  probe FAILED: ${probe.status} — ${JSON.stringify(probe.error)}`);
      }
    }
    if (value.error) console.log(`  error: ${value.error}`);
    console.log(value.ok ? 'Embedding route is serving.' : 'Embedding route is NOT serving.');
  });

  return report.ok ? 0 : 1;
}

/**
 * Emit the environment that points ainish-rag at this router.
 *
 * Without an explicit `AINISH_EMBED_API_BASE`, ainish-rag auto-detects a provider key from the PQC
 * store and calls OpenRouter directly — which silently bypasses this router's failover and key
 * brokerage. The base must be set explicitly, and the correct syntax differs per shell and per OS,
 * so the caller asks for a dialect instead of hand-editing exports.
 */
function emitEmbeddingEnvReport(options) {
  const base = client.baseUrl(options.host, options.port);
  const dims = Number.isFinite(options.dimensions) ? options.dimensions : null;
  const values = {
    AINISH_EMBED_API_BASE: `${base}/v1`,
    AINISH_EMBED_MODEL: options.routeId || 'local-router/fallback-embedding',
    AINISH_EMBED_API_KEY: 'local-router',
    ...(dims ? { AINISH_EMBED_DIM: String(dims) } : {})
  };

  const dialect = options.shell || detectShellDialect();
  const lines = Object.entries(values).map(([key, value]) => {
    switch (dialect) {
      case 'powershell':
        return `$env:${key} = "${value}"`;
      case 'cmd':
        return `set ${key}=${value}`;
      case 'fish':
        return `set -gx ${key} ${value}`;
      default:
        return `export ${key}="${value}"`;
    }
  });

  return { baseUrl: base, routeId: values.AINISH_EMBED_MODEL, shell: dialect, env: values, lines };
}

function detectShellDialect() {
  if (process.platform === 'win32' && process.env.PSModulePath) return 'powershell';
  if (process.platform === 'win32') return 'cmd';
  const shell = path.basename(String(process.env.SHELL || 'sh')).toLowerCase();
  if (shell.includes('fish')) return 'fish';
  return 'posix';
}

function cmdConfig(options) {
  const url = `${client.baseUrl(options.host, options.port)}/config`;
  if (options.open) {
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
    spawn(opener, [url], { stdio: 'ignore', detached: true }).unref();
  }
  emitOrJson(options, { url }, () => {
    console.log(url);
    console.log('Use the Config UI to manage keys, fallback chains, and catalog source.');
    console.log('Planned: LiteLLM-inspired proxy admin panel (test chat, model matrix) at this URL.');
  });
  return 0;
}

function cmdVersion(options) {
  const payload = { name: 'localrouter', version: VERSION, localRouterCli: path.join(__dirname, 'local-router.js') };
  emitOrJson(options, payload, () => console.log(`localrouter version ${VERSION}`));
  return 0;
}

async function main() {
  const argv = process.argv.slice(2);
  if (!argv.length || argv[0] === 'help' || argv[0] === '--help' || argv[0] === '-h') {
    usage();
    return 0;
  }

  const command = argv[0];
  const options = parseGlobalOptions(argv.slice(1));
  const args = options.rest;
  const sub = args[0];

  try {
    if (command === 'version' || command === '-v' || command === '--version') {
      return cmdVersion(options);
    }

    if (command === 'serve') {
      delegateLocalRouter(['start', '--foreground', '--host', options.host, '--port', String(options.port)]);
      return 0;
    }

    if (command === 'start' || command === 'stop' || command === 'status') {
      delegateLocalRouter([command, '--host', options.host, '--port', String(options.port)]);
      return 0;
    }

    if (command === 'route') {
      delegateLocalRouter(['route', ...args]);
      return 0;
    }

    if (command === 'list') {
      await cmdList(options);
      return 0;
    }

    if (command === 'show') {
      await cmdShow(args[0], options);
      return 0;
    }

    if (command === 'ps') {
      await cmdPs(options);
      return 0;
    }

    if (command === 'keys') {
      if (sub === 'list') {
        await cmdKeysList(options);
        return 0;
      }
      if (sub === 'set') {
        await cmdKeysSet(args[1], options);
        return 0;
      }
      if (sub === 'unset') {
        await cmdKeysUnset(args[1], options);
        return 0;
      }
      throw new Error('Unknown keys subcommand. Use: list | set | unset');
    }

    if (command === 'providers') {
      await cmdProviders(options);
      return 0;
    }

        if (command === 'verify') {
      return await cmdVerify(options);
    }

    if (command === 'embedding') {
      return await cmdEmbedding(options);
    }

    if (command === 'embedding-env') {
      const report = emitEmbeddingEnvReport(options);
      emitOrJson(options, report, (value) => {
        console.log(`# Point ainish-rag at ${value.baseUrl} (${value.shell} syntax)`);
        console.log(`# Without AINISH_EMBED_API_BASE, ainish-rag auto-detects a provider key and`);
        console.log(`# calls that provider directly, bypassing this router's failover.`);
        for (const line of value.lines) console.log(line);
      });
      return 0;
    }

    if (command === 'config') {
      return cmdConfig(options);
    }

    if (command === 'account') {
      const pqcEnt = require(path.join(__dirname, '..', 'build', 'pqc-entitlement.js'));
      const action = sub || 'status';
      if (action === 'status') {
        const status = pqcEnt.evaluateAccountLeaseStatus();
        emitOrJson(options, status, (s) => {
          if (!s.paired) {
            console.log(`Account: not paired (control plane: ${s.controlPlaneUrl})`);
            console.log(`Host:    ${s.hostPlatform || process.platform} (${s.runtimeEnvironment || 'cli'}${s.sharedHostIdentity ? ' · shared Windows host identity' : ''})`);
            console.log('Sign in with Google, Apple, or Microsoft at https://local-router.com/dashboard to generate a pairing code.');
            return;
          }
          console.log(`Account: ${s.email} (${s.provider}) · tier=${s.tier} · valid=${s.valid}${s.reason ? ` (${s.reason})` : ''}`);
          console.log(`Device:  ${s.deviceId} · host=${s.hostPlatform || process.platform} (${s.runtimeEnvironment || 'cli'}${s.sharedHostIdentity ? ' · shared Windows host identity' : ''})`);
          console.log(`PQC Hash: ${s.pqcBindingHash}`);
          console.log(`Lease:   expires ${s.leaseExpiresAt || 'n/a'} · signer ${s.signingKeyFingerprint || 'n/a'}`);
        });
        return status.paired && !status.valid ? 1 : 0;
      }
      if (action === 'pair') {
        const code = options.code || args[1];
        if (!code) throw new Error('Usage: localrouter account pair --code <lrp_...> [--email <addr>] [--label <name>]');
        const status = await pqcEnt.pairWithControlPlane({
          pairingCode: code,
          email: options.email,
          label: options.label,
          controlPlaneUrl: options.controlPlaneUrl
        });
        emitOrJson(options, status, (s) => {
          console.log(`Paired ${s.deviceId} to ${s.email} (${s.provider}) · tier=${s.tier}`);
          console.log(`PQC Binding Hash: ${s.pqcBindingHash}`);
          console.log(`Lease expires:    ${s.leaseExpiresAt}`);
        });
        return 0;
      }
      if (action === 'refresh') {
        const status = await pqcEnt.refreshLeaseFromControlPlane();
        emitOrJson(options, status, (s) => {
          console.log(`Renewed ML-DSA-65 lease for ${s.deviceId} (${s.email}) · tier=${s.tier} · expires ${s.leaseExpiresAt}`);
        });
        return 0;
      }
      if (action === 'unpair') {
        const removed = pqcEnt.unpairLocalAccount();
        const out = { unpaired: true, removed };
        emitOrJson(options, out, () => {
          console.log(removed ? 'Local account lease removed.' : 'No local account lease was present.');
        });
        return 0;
      }
      if (action === 'api-key') {
        const doRevoke = Boolean(options.revoke);
        const doGenerate = Boolean(options.generate || options.rotate);
        const doCopy = Boolean(options.copy);
        const doRaw = Boolean(options.raw);
        if (doRevoke) {
          const out = await pqcEnt.revokeAccountInferenceKey();
          emitOrJson(options, out, (r) => {
            console.log(`Account lrk_ API key revoked (leaseRefreshed=${r.leaseRefreshed}).`);
          });
          return 0;
        }
        if (doGenerate) {
          const out = await pqcEnt.generateAccountInferenceKey();
          if (doCopy) {
            const copyCmd = process.platform === 'darwin'
              ? { bin: 'pbcopy', args: [] }
              : process.platform === 'win32'
                ? { bin: 'clip', args: [] }
                : { bin: 'xclip', args: ['-selection', 'clipboard'] };
            const copied = spawnSync(copyCmd.bin, copyCmd.args, { input: out.inferenceKey, stdio: ['pipe', 'ignore', 'ignore'] });
            if (copied.status !== 0) {
              throw new Error(`Clipboard copy failed (${copyCmd.bin}); re-run with --raw to print once.`);
            }
          }
          if (options.json) {
            const safeOut = doRaw ? out : { ...out, inferenceKey: '[copied-or-redacted; pass --raw to emit]' };
            console.log(JSON.stringify(safeOut, null, 2));
          } else {
            console.log(`Generated account lrk_ API key (${out.prefix}) · endpoint=${out.inferenceEndpoint}`);
            console.log(`Lease refreshed: ${out.leaseRefreshed}${out.leaseRefreshError ? ` (${out.leaseRefreshError})` : ''}`);
            if (doCopy) console.log('Copied to clipboard (not echoed). Save it now — shown once.');
            else if (doRaw) console.log(out.inferenceKey);
            else console.log('Pass --copy (recommended) or --raw when generating to retrieve the secret once.');
          }
          return 0;
        }
        const status = await pqcEnt.getAccountInferenceKeyStatus();
        emitOrJson(options, status, (s) => {
          console.log(`Account lrk_ API key: ${s.configured ? `configured (${s.prefix})` : 'not configured'}`);
          console.log(`Endpoint: ${s.inferenceEndpoint} · Model: ${s.recommendedModel}`);
          console.log(`Tier: ${s.tier} · Managed HTTPS entitled: ${s.remoteBridgeEntitled}`);
          if (s.primaryDeviceId) console.log(`Primary machine: ${s.primaryDeviceId}`);
          if (s.createdAt) console.log(`Created: ${s.createdAt}`);
        });
        return 0;
      }
      if (action === 'primary') {
        const deviceId = args[1];
        if (!deviceId) throw new Error('Usage: localrouter account primary <device-id> [--json]');
        const out = await pqcEnt.setPrimaryAccountDevice(deviceId);
        emitOrJson(options, out, (r) => {
          console.log(`Primary serving machine set to ${r.primaryDeviceId}${r.label ? ` (${r.label})` : ''}.`);
        });
        return 0;
      }
      throw new Error('Unknown account subcommand. Use: status | pair | refresh | api-key | primary | unpair');
    }

    if (command === 'bridge-key') {
      const pqcEnt = require(path.join(__dirname, '..', 'build', 'pqc-entitlement.js'));
      const baseUrl = `http://${options.host}:${options.port}`;

      const copyToClipboard = (text) => {
        const candidates = process.platform === 'darwin'
          ? [['pbcopy', []]]
          : process.platform === 'win32'
            ? [['clip', []]]
            : [['clip.exe', []], ['wl-copy', []], ['xclip', ['-selection', 'clipboard']], ['xsel', ['--clipboard', '--input']]];
        for (const [cmd, cmdArgs] of candidates) {
          const r = spawnSync(cmd, cmdArgs, { input: text, encoding: 'utf8' });
          if (r.status === 0) return cmd;
        }
        throw new Error('No clipboard tool found (pbcopy / clip / wl-copy / xclip)');
      };

      if (options.rotate) {
        let result;
        try {
          const res = await fetch(`${baseUrl}/api/bridge-key/rotate`, { method: 'POST' });
          if (res.ok) result = await res.json();
        } catch { /* server offline — rotate local identity directly */ }
        if (!result) {
          const rotated = pqcEnt.rotateMachineBridgeAccessKey();
          result = {
            rotated: true,
            source: 'machine-pqc',
            deviceId: rotated.deviceId,
            epoch: rotated.epoch,
            fingerprint: rotated.fingerprint
          };
        }
        emitOrJson(options, result, (r) => {
          console.log(`Rotated machine PQC bridge key: device=${r.deviceId} epoch=${r.epoch} fingerprint=${r.fingerprint}`);
          if (r.overriddenBy) {
            console.log(`Note: active key is currently overridden by ${r.overriddenBy}.`);
          }
        });
        return 0;
      }

      if (options.injectPqc) {
        const derived = pqcEnt.deriveMachineBridgeAccessKey();
        const pqcBin = process.platform === 'win32' ? 'pqc-secrets.cmd' : 'pqc-secrets';
        const injectRes = spawnSync(pqcBin, ['set', '--stdin'], {
          input: `LOCAL_ROUTER_ACCESS_KEY=${derived.accessKey}\n`,
          encoding: 'utf8',
          timeout: 15000
        });
        if (injectRes.error || injectRes.status !== 0) {
          const detail = (injectRes.stderr || injectRes.error?.message || `exit ${injectRes.status}`).trim();
          throw new Error(`Failed to inject LOCAL_ROUTER_ACCESS_KEY into pqc-secrets: ${detail}`);
        }
        const out = {
          injected: true,
          keyName: 'LOCAL_ROUTER_ACCESS_KEY',
          source: 'machine-pqc',
          deviceId: derived.deviceId,
          epoch: derived.epoch,
          fingerprint: derived.fingerprint
        };
        emitOrJson(options, out, (r) => {
          console.log(`Injected machine PQC bridge key into pqc-secrets as ${r.keyName} (device=${r.deviceId}, epoch=${r.epoch}, fingerprint=${r.fingerprint}).`);
          console.log('Restart local-router so the running server picks up the synced vault entry.');
        });
        return 0;
      }

      if (options.copy || options.raw) {
        let revealed = null;
        try {
          const res = await fetch(`${baseUrl}/api/bridge-key/reveal`, { method: 'POST' });
          if (res.ok) revealed = await res.json();
        } catch { /* fallback to offline local derivation */ }
        if (!revealed) {
          const derived = pqcEnt.deriveMachineBridgeAccessKey();
          const envKey = (process.env.LOCAL_ROUTER_ACCESS_KEY || '').trim();
          const activeKey = envKey || derived.accessKey;
          revealed = {
            accessKey: activeKey,
            source: envKey ? 'env' : 'machine-pqc',
            deviceId: derived.deviceId,
            epoch: derived.epoch,
            fingerprint: pqcEnt.bridgeKeyFingerprint(activeKey)
          };
        }
        if (options.copy) {
          const tool = copyToClipboard(revealed.accessKey);
          if (options.json) {
            emitJson({ copied: true, clipboardTool: tool, source: revealed.source, deviceId: revealed.deviceId, epoch: revealed.epoch, fingerprint: revealed.fingerprint });
          } else {
            console.log(`Copied bridge access key to clipboard via ${tool} (source=${revealed.source}, fingerprint=${revealed.fingerprint}).`);
          }
          return 0;
        }
        process.stdout.write(`${revealed.accessKey}\n`);
        return 0;
      }

      let status = null;
      try {
        const res = await fetch(`${baseUrl}/api/bridge-key/status`);
        if (res.ok) status = await res.json();
      } catch { /* fallback to local metadata */ }
      if (!status) {
        const derived = pqcEnt.deriveMachineBridgeAccessKey();
        const envKey = (process.env.LOCAL_ROUTER_ACCESS_KEY || '').trim();
        status = {
          configured: true,
          source: envKey ? 'env' : 'machine-pqc',
          deviceId: derived.deviceId,
          devicePubHash: derived.devicePubHash,
          epoch: derived.epoch,
          fingerprint: envKey ? pqcEnt.bridgeKeyFingerprint(envKey) : derived.fingerprint
        };
      }
      emitOrJson(options, status, (s) => {
        console.log(`Bridge key source: ${s.source} · device=${s.deviceId} · epoch=${s.epoch} · fingerprint=${s.fingerprint}`);
        if (s.machineIdHash) console.log(`Machine hash:      ${s.machineIdHash.slice(0, 16)}… · app=${s.appMachineHash || 'n/a'}`);
        console.log('Use `localrouter bridge-key --copy` (zero-echo clipboard) or `--inject-pqc` (store in pqc-secrets).');
      });
      return 0;
    }

    if (command === 'bridge') {
      const bridgeMod = require(path.join(__dirname, '..', 'build', 'bridge-tunnel.js'));
      const baseUrl = `http://${options.host}:${options.port}`;
      const action = sub || 'status';

      if (action === 'copy-key') {
        process.argv = [process.argv[0], process.argv[1], 'bridge-key', '--copy', ...(options.json ? ['--json'] : [])];
        return await main();
      }

      if (action === 'status') {
        let status = null;
        try {
          const res = await fetch(`${baseUrl}/api/bridge/status`);
          if (res.ok) status = await res.json();
        } catch { /* fallback to offline inspection */ }
        if (!status) status = bridgeMod.getBridgeTunnelStatus();
        emitOrJson(options, status, (s) => {
          console.log(`Cloudflared Bridge: ${s.running ? `RUNNING (${s.mode}${s.pid ? `, pid ${s.pid}` : ''})` : 'STOPPED'}`);
          console.log(`Binary:             ${s.cloudflaredInstalled ? `${s.cloudflaredPath} (${s.cloudflaredVersion})` : `not installed (${s.installHint})`}`);
          if (s.publicUrl) console.log(`Public URL:         ${s.publicUrl}`);
          console.log(`Device / Tier:      ${s.deviceId} · tier=${s.tier} · paired=${s.paired} · allowed=${s.bridgeAllowed}${s.blockedReason ? ` (${s.blockedReason})` : ''}`);
          console.log(`Machine Hash:       ${s.machineIdHash}`);
          console.log(`App Machine Hash:   ${s.appMachineHash}`);
          console.log(`Bridge Key:         source=${s.bridgeKeySource} · fingerprint=${s.bridgeKeyFingerprint || 'n/a'} · tokenFile=${s.tokenFileConfigured ? 'configured (0600)' : 'not set'}`);
        });
        return 0;
      }

      if (action === 'set-token') {
        if (!options.tokenStdin) {
          throw new Error('Pass tunnel token via stdin so it never appears in shell history/argv: printf "%s" "$TOKEN" | localrouter bridge set-token --token-stdin');
        }
        const raw = fs.readFileSync(0, 'utf8').trim();
        let saved = null;
        try {
          const res = await fetch(`${baseUrl}/api/bridge/token`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ token: raw })
          });
          if (res.ok) saved = await res.json();
        } catch { /* fallback to local file write */ }
        if (!saved) {
          saved = bridgeMod.saveBridgeTunnelToken(raw);
        }
        emitOrJson(options, { saved: true, tokenFilePath: saved.tokenFilePath || bridgeMod.bridgeTokenPath() }, (r) => {
          console.log(`Saved Cloudflare Tunnel token (mode 0600) at ${r.tokenFilePath}`);
        });
        return 0;
      }

      if (action === 'clear-token') {
        const removed = bridgeMod.clearBridgeTunnelToken();
        emitOrJson(options, { cleared: true, removed }, () => {
          console.log(removed ? 'Removed saved Cloudflare Tunnel token.' : 'No saved tunnel token was present.');
        });
        return 0;
      }

      if (action === 'start') {
        const res = await fetch(`${baseUrl}/api/bridge/start`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(options.mode ? { mode: options.mode } : {})
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          const err = new Error(body.error || `Failed to start bridge (HTTP ${res.status})`);
          err.code = body.code || 'BRIDGE_START_FAILED';
          throw err;
        }
        emitOrJson(options, body, (s) => {
          console.log(`Started Cloudflared bridge (${s.mode}${s.pid ? `, pid ${s.pid}` : ''})${s.publicUrl ? ` -> ${s.publicUrl}` : ''}`);
        });
        return 0;
      }

      if (action === 'stop') {
        const res = await fetch(`${baseUrl}/api/bridge/stop`, { method: 'POST' });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `Failed to stop bridge (HTTP ${res.status})`);
        emitOrJson(options, body, (r) => {
          console.log(r.stopped ? `Stopped Cloudflared bridge (pid ${r.pid}).` : 'No router-managed Cloudflared bridge was running.');
        });
        return 0;
      }

      throw new Error('Unknown bridge subcommand. Use: status | start | stop | set-token | clear-token | copy-key');
    }

    if (command === 'agents') {
      const baseUrl = `http://${options.host}:${options.port}`;
      const action = (sub || 'status').toLowerCase();
      const targetArg = (args[1] || '').toLowerCase();
      const validHarnesses = ['claude', 'codex', 'hermes', 'pi'];

      if (action === 'status') {
        let payload = null;
        try {
          const res = await fetch(`${baseUrl}/api/agents-proxy/status`);
          if (res.ok) payload = await res.json();
        } catch {
          // Offline fallback using compiled modules directly.
        }
        if (!payload) {
          const persistence = require(path.join(__dirname, '..', 'build', 'config-persistence.js'));
          const harnessStatus = require(path.join(__dirname, '..', 'build', 'agent-harness-status.js'));
          const cfg = persistence.loadAgentProxyConfig();
          payload = { ok: true, status: harnessStatus.collectAgentHarnessStatus(cfg, { baseUrl }) };
        }
        const s = payload.status || payload;
        emitOrJson(options, s, (st) => {
          console.log(`Agent CLI Inference Shimming (${st.baseUrl || baseUrl}):`);
          const rows = [
            ['claude', st.claude?.interception?.enabled, `mode=${st.claude?.interception?.routingMode || 'shim'} env=${st.claude?.env?.applied ? 'ok' : 'stale'} (${st.claude?.env?.mode || ''}) settings=${st.claude?.config?.settingsState || 'missing'}`],
            ['codex', st.codex?.interception?.enabled, `mode=${st.codex?.interception?.routingMode || 'profile'} model=${st.codex?.interception?.model || 'default'} env=${st.codex?.env?.applied ? 'ok' : 'stale'} cfg=${st.codex?.config?.providerBlock}/${st.codex?.config?.profile}`],
            ['hermes', st.hermes?.interception?.enabled, `model=${st.hermes?.interception?.model || 'default'} default=${Boolean(st.hermes?.interception?.setDefaultModel)} wired=${Boolean(st.hermes?.config?.providerPresent)}`],
            ['pi', st.pi?.interception?.enabled, `model=${st.pi?.interception?.model || 'default'} default=${Boolean(st.pi?.interception?.setDefaultModel)} state=${st.pi?.config?.providerState || 'missing'}`]
          ];
          for (const [name, enabled, detail] of rows) {
            console.log(`  ${name.padEnd(8)} ${enabled ? 'ON  (shimmed)' : 'OFF (native) '}  ${detail}`);
          }
          const warnSources = [
            ['claude', !st.claude?.interception?.enabled || st.claude?.interception?.routingMode === 'shim', st.claude?.config?.unmanagedOverride?.warnings],
            ['codex', !st.codex?.interception?.enabled || st.codex?.interception?.routingMode === 'profile', st.codex?.config?.unmanagedOverride?.warnings],
            ['hermes', !st.hermes?.interception?.enabled, st.hermes?.config?.unmanagedOverride?.warnings],
            ['pi', !st.pi?.interception?.enabled, st.pi?.config?.unmanagedOverride?.warnings]
          ];
          for (const [name, shouldWarn, warnings] of warnSources) {
            if (shouldWarn && Array.isArray(warnings) && warnings.length > 0) {
              for (const w of warnings) {
                console.log(`  [warn:${name}] ${w}`);
              }
            }
          }
        });
        return 0;
      }

      if (action === 'clean') {
        const target = targetArg || 'all';
        if (target !== 'all' && !validHarnesses.includes(target)) {
          throw new Error('Specify a harness: localrouter agents clean [claude|codex|hermes|pi|all]');
        }
        let result = null;
        try {
          const res = await fetch(`${baseUrl}/api/agents-proxy/clean-native`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ harness: target, disable: false })
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
          result = body;
        } catch (err) {
          if (err && /ECONNREFUSED|fetch failed|Failed to fetch/i.test(String(err.message || err))) {
            const persistence = require(path.join(__dirname, '..', 'build', 'config-persistence.js'));
            const envSync = require(path.join(__dirname, '..', 'build', 'agent-env-sync.js'));
            const claudeSync = require(path.join(__dirname, '..', 'build', 'agent-claude-config.js'));
            const codexSync = require(path.join(__dirname, '..', 'build', 'agent-codex-config.js'));
            const hermesSync = require(path.join(__dirname, '..', 'build', 'agent-hermes-config.js'));
            const piSync = require(path.join(__dirname, '..', 'build', 'agent-pi-config.js'));
            const cfg = persistence.loadAgentProxyConfig();
            const targets = target === 'all' ? validHarnesses : [target];
            if (targets.includes('claude') && cfg.claudeCode.routingMode === 'settings') cfg.claudeCode.enabled = false;
            if (targets.includes('codex') && cfg.codex.routingMode === 'global') cfg.codex.enabled = false;
            if (targets.includes('hermes') && cfg.hermes?.setDefaultModel) cfg.hermes.enabled = false;
            if (targets.includes('pi') && cfg.pi?.setDefaultModel) cfg.pi.enabled = false;
            persistence.saveAgentProxyConfig(cfg);
            const applied = {
              env: envSync.syncSystemAgentEnv({
                baseUrl,
                claudeEnabled: Boolean(cfg.claudeCode?.enabled),
                codexEnabled: Boolean(cfg.codex?.enabled),
                skipOsEnvironment: process.env.LOCAL_ROUTER_SKIP_OS_ENV === '1'
              }),
              claude: claudeSync.syncClaudeHarnessConfig({
                enabled: Boolean(cfg.claudeCode?.enabled),
                routingMode: cfg.claudeCode?.routingMode === 'settings' ? 'settings' : 'shim',
                baseUrl
              }),
              codex: codexSync.syncCodexHarnessConfig({
                enabled: Boolean(cfg.codex?.enabled),
                model: cfg.codex.model,
                routingMode: cfg.codex?.routingMode === 'global' ? 'global' : 'profile',
                cleanLegacyOverrides: targets.includes('codex'),
                baseUrl
              }),
              hermes: hermesSync.syncHermesHarnessConfig({
                enabled: Boolean(cfg.hermes?.enabled),
                model: cfg.hermes.model,
                syncProfiles: cfg.hermes.syncProfiles !== false,
                setDefaultModel: Boolean(cfg.hermes?.setDefaultModel),
                baseUrl
              }),
              pi: piSync.syncPiHarnessConfig({
                enabled: Boolean(cfg.pi?.enabled),
                model: cfg.pi.model,
                setDefaultModel: Boolean(cfg.pi?.setDefaultModel),
                baseUrl
              })
            };
            result = { ok: true, offline: true, config: cfg, applied };
          } else {
            throw err;
          }
        }
        emitOrJson(options, result, (r) => {
          console.log(`Cleaned Local Router native-config overrides for: ${target}${r.offline ? ' (applied offline)' : ''}.`);
        });
        return 0;
      }

      if (action === 'enable' || action === 'disable') {
        const enable = action === 'enable';
        const targets = targetArg === 'all'
          ? validHarnesses
          : (validHarnesses.includes(targetArg) ? [targetArg] : []);
        if (targets.length === 0) {
          throw new Error('Specify a harness: localrouter agents enable|disable <claude|codex|hermes|pi|all> [--model <id>] [--mode profile|global|shim|settings] [--set-default]');
        }
        const patch = {};
        for (const h of targets) {
          if (h === 'claude') {
            patch.claudeCode = {
              enabled: enable,
              ...(options.mode && (options.mode === 'shim' || options.mode === 'settings') ? { routingMode: options.mode } : {})
            };
          } else if (h === 'codex') {
            patch.codex = {
              enabled: enable,
              ...(options.model ? { model: options.model } : {}),
              ...(options.mode && (options.mode === 'profile' || options.mode === 'global') ? { routingMode: options.mode } : {})
            };
          } else {
            patch[h] = {
              enabled: enable,
              ...(options.model ? { model: options.model } : {}),
              ...(typeof options.setDefault === 'boolean' ? { setDefaultModel: options.setDefault } : {})
            };
          }
        }

        let result = null;
        try {
          const res = await fetch(`${baseUrl}/api/agents-proxy`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(patch)
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
          result = body;
        } catch (err) {
          // If server is unreachable, apply offline to config + env + harness files.
          if (err && /ECONNREFUSED|fetch failed|Failed to fetch/i.test(String(err.message || err))) {
            const persistence = require(path.join(__dirname, '..', 'build', 'config-persistence.js'));
            const envSync = require(path.join(__dirname, '..', 'build', 'agent-env-sync.js'));
            const claudeSync = require(path.join(__dirname, '..', 'build', 'agent-claude-config.js'));
            const codexSync = require(path.join(__dirname, '..', 'build', 'agent-codex-config.js'));
            const hermesSync = require(path.join(__dirname, '..', 'build', 'agent-hermes-config.js'));
            const piSync = require(path.join(__dirname, '..', 'build', 'agent-pi-config.js'));
            const cfg = persistence.loadAgentProxyConfig();
            if (patch.claudeCode) {
              cfg.claudeCode.enabled = patch.claudeCode.enabled;
              if (patch.claudeCode.routingMode) cfg.claudeCode.routingMode = patch.claudeCode.routingMode;
            }
            if (patch.codex) {
              cfg.codex.enabled = patch.codex.enabled;
              if (patch.codex.model) cfg.codex.model = patch.codex.model;
              if (patch.codex.routingMode) cfg.codex.routingMode = patch.codex.routingMode;
            }
            if (patch.hermes) {
              cfg.hermes = { ...(cfg.hermes || { enabled: false, model: 'local-router/fallback-models', syncProfiles: true, setDefaultModel: false }), ...patch.hermes };
            }
            if (patch.pi) {
              cfg.pi = { ...(cfg.pi || { enabled: false, model: 'local-router/fallback-models', setDefaultModel: false }), ...patch.pi };
            }
            persistence.saveAgentProxyConfig(cfg);
            const applied = {
              env: envSync.syncSystemAgentEnv({
                baseUrl,
                claudeEnabled: Boolean(cfg.claudeCode?.enabled),
                codexEnabled: Boolean(cfg.codex?.enabled),
                skipOsEnvironment: process.env.LOCAL_ROUTER_SKIP_OS_ENV === '1'
              }),
              claude: claudeSync.syncClaudeHarnessConfig({
                enabled: Boolean(cfg.claudeCode?.enabled),
                routingMode: cfg.claudeCode?.routingMode === 'settings' ? 'settings' : 'shim',
                baseUrl
              }),
              codex: codexSync.syncCodexHarnessConfig({
                enabled: Boolean(cfg.codex?.enabled),
                model: cfg.codex.model,
                routingMode: cfg.codex?.routingMode === 'global' ? 'global' : 'profile',
                baseUrl
              }),
              hermes: hermesSync.syncHermesHarnessConfig({
                enabled: Boolean(cfg.hermes?.enabled),
                model: cfg.hermes.model,
                syncProfiles: cfg.hermes.syncProfiles !== false,
                setDefaultModel: Boolean(cfg.hermes?.setDefaultModel),
                baseUrl
              }),
              pi: piSync.syncPiHarnessConfig({
                enabled: Boolean(cfg.pi?.enabled),
                model: cfg.pi.model,
                setDefaultModel: Boolean(cfg.pi?.setDefaultModel),
                baseUrl
              })
            };
            result = { ok: true, offline: true, config: cfg, applied };
          } else {
            throw err;
          }
        }

        emitOrJson(options, result, (r) => {
          console.log(`${enable ? 'Enabled' : 'Disabled'} Local Router inference shimming for: ${targets.join(', ')}${r.offline ? ' (applied offline)' : ''}.`);
          if (!enable) {
            console.log('Loopback env vars and managed/legacy Local Router overrides cleaned; CLI shims now pass through directly to native subscriptions.');
          }
        });
        return 0;
      }

      throw new Error('Unknown agents subcommand. Use: status | enable <harness|all> | disable <harness|all> | clean [harness|all]');
    }

    throw new Error(`Unknown command: ${command}`);
  } catch (error) {
    if (options.json) {
      emitJson({ error: error.message || String(error), code: error.code || 'ERROR' });
    } else {
      console.error(error.message || String(error));
    }
    if (error.code === 'ENOTRUNNING') {
      return 2;
    }
    return 1;
  }
}

main().then((code) => {
  if (typeof code === 'number') {
    process.exitCode = code;
  }
});
