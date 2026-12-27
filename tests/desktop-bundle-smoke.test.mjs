import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

import { scrubbedEnv } from './test-env.mjs';
import { getPqcBinPath } from '../build/pqc-bin-path.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const rootDir = resolve(__dirname, '..');

test('desktop esbuild bundle contains zero Express Response/Request constructors and serves streaming fallback-models SSE', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'lr-desktop-bundle-smoke-'));
  const bundleDir = join(workDir, 'bundle');
  const configDir = join(workDir, 'config');
  const bundleFile = join(bundleDir, 'local-router-server.cjs');
  let upstreamServer = null;
  let child = null;

  try {
    // 1. Build the exact CommonJS bundle shipped inside the Desktop App.
    execFileSync(
      process.execPath,
      [join(rootDir, 'scripts', 'bundle-desktop-server.mjs'), '--out', bundleDir],
      { cwd: rootDir, stdio: 'pipe' }
    );

    const bundleSource = readFileSync(bundleFile, 'utf8');
    assert.equal(
      /\b(?:new\s+)?\w*express\w*\.(?:Response|Request)\b/.test(bundleSource),
      false,
      'Desktop CJS bundle must never reference express.Response or express.Request as runtime values'
    );

    // 1b. Verify bundled pqc-secrets helpers are packaged inside bundleDir/bin
    //     and preferred ahead of external symlinks / PATH entries.
    for (const helper of ['pqc-secrets', 'pqc-secrets.cmd', 'pqc-secrets.darwin-arm64']) {
      assert.equal(
        existsSync(join(bundleDir, 'bin', helper)),
        true,
        `Desktop bundle must include bin/${helper} inside the app resource directory`
      );
    }
    const resolvedBin = getPqcBinPath({
      bundleDir,
      cwd: workDir,
      homeDir: workDir,
      env: { PATH: '' }
    });
    assert.ok(
      resolvedBin.startsWith(join(bundleDir, 'bin')),
      `Expected getPqcBinPath() to resolve inside bundled ${join(bundleDir, 'bin')}, got: ${resolvedBin}`
    );

    // 2. Start a mock OpenAI-compatible SSE upstream server.
    upstreamServer = createServer(async (req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          object: 'list',
          data: [{ id: 'smoke-stream-model', object: 'model', context_length: 128000 }]
        }));
        return;
      }
      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        for await (const _chunk of req) { /* drain body */ }
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache'
        });
        res.write(`data: ${JSON.stringify({ id: 'chatcmpl-smoke', object: 'chat.completion.chunk', model: 'smoke-stream-model', choices: [{ index: 0, delta: { role: 'assistant', content: 'Hello ' }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: 'chatcmpl-smoke', object: 'chat.completion.chunk', model: 'smoke-stream-model', choices: [{ index: 0, delta: { content: 'desktop-bundle!' }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: 'chatcmpl-smoke', object: 'chat.completion.chunk', model: 'smoke-stream-model', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.writeHead(404).end();
    });
    upstreamServer.listen(0, '127.0.0.1');
    await once(upstreamServer, 'listening');
    const upstreamAddr = upstreamServer.address();
    const upstreamBaseUrl = `http://127.0.0.1:${upstreamAddr.port}/v1`;

    // 3. Configure a single-step fallback-models chain pointing to the mock upstream.
    const port = 19200 + Math.floor(Math.random() * 700);
    const routerBaseUrl = `http://127.0.0.1:${port}`;
    execFileSync(process.execPath, ['-e', `require('fs').mkdirSync(${JSON.stringify(configDir)}, { recursive: true })`]);
    writeFileSync(
      join(configDir, 'router-settings.json'),
      JSON.stringify({
        fallbackModelsText: 'openrouter/smoke-stream-model\n',
        routes: [{ id: 'fallback-models', models: ['openrouter/smoke-stream-model'], disabledModels: [] }]
      }, null, 2),
      'utf8'
    );

    // 4. Launch the actual bundled desktop server CJS and stream through fallback-models.
    let logs = '';
    child = spawn(process.execPath, [bundleFile], {
      cwd: workDir,
      env: {
        ...scrubbedEnv(),
        HOME: workDir,
        USERPROFILE: workDir,
        PORT: String(port),
        LOCAL_ROUTER_CONFIG_DIR: configDir,
        LOCAL_ROUTER_ROUTES_CONFIG: join(configDir, 'router-settings.json'),
        LOCAL_ROUTER_SKIP_OLLAMA_ENSURE: 'true',
        LOCAL_ROUTER_SKIP_PQC_LOAD: 'true',
        LOCAL_ROUTER_CLOUD_SYNC: 'false',
        LOCAL_ROUTER_DISABLE_BRIDGE_AUTOSTART: '1',
        LOCALROUTER_OPENROUTER_API_KEY: 'sk-or-smoke-test-key',
        OPENROUTER_API_KEY: 'sk-or-smoke-test-key',
        LOCAL_ROUTER_PROVIDER_OPENROUTER_BASE_URL: upstreamBaseUrl
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    child.stdout.on('data', (c) => { logs += c.toString('utf8'); });
    child.stderr.on('data', (c) => { logs += c.toString('utf8'); });

    let ready = false;
    for (let i = 0; i < 60; i += 1) {
      if (child.exitCode !== null) break;
      try {
        const probe = await fetch(`${routerBaseUrl}/api/version`);
        if (probe.ok) {
          ready = true;
          break;
        }
      } catch { /* retry */ }
      await delay(200);
    }
    assert.equal(ready, true, `Bundled desktop server failed to start:\n${logs}`);

    // Seed custom/discovered model if needed and stream through fallback-models.
    const res = await fetch(`${routerBaseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'local-router/fallback-models',
        stream: true,
        messages: [{ role: 'user', content: 'Say hello' }]
      })
    });
    const bodyText = await res.text();
    assert.equal(res.status, 200, `Expected 200 SSE from bundled desktop server, got ${res.status}: ${bodyText}\n${logs}`);
    assert.match(bodyText, /Hello /);
    assert.match(bodyText, /desktop-bundle!/);
    assert.match(bodyText, /data: \[DONE\]/);
  } finally {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await Promise.race([once(child, 'exit'), delay(3000)]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
    if (upstreamServer) {
      upstreamServer.close();
    }
    rmSync(workDir, { recursive: true, force: true });
  }
});
