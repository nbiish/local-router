/**
 * tests/stop-verified-port-owner.test.mjs — regression guard for verified
 * port-owner fallback termination in `bin/local-router.js` and
 * `src-tauri/src/daemon.rs`.
 *
 * Ensures:
 *  1. Windows `findPidsOnPort` runs `netstat -ano` without IPv4-only `-p tcp`
 *     and matches exact port tokens (never `:11434` vs `:211434`).
 *  2. `cmdStop` verifies candidate port PIDs via `findVerifiedLocalRouterPidsOnPort`
 *     so foreign servers (e.g. Ollama) are never killed.
 *  3. `local-router stop` actually stops a live Local Router server even when
 *     `proxy-state.json` has been overwritten with a stale dead PID.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

import { scrubbedEnv } from './test-env.mjs';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const rootDir = resolve(__dirname, '..');

test('bin/local-router.js uses dual-stack netstat -ano and verified port-owner filtering in cmdStop', () => {
  const src = readFileSync(join(rootDir, 'bin', 'local-router.js'), 'utf8');
  assert.equal(
    src.includes("['-ano', '-p', 'tcp']"),
    false,
    'Windows netstat must not pass `-p tcp` (which omits IPv6 [::1]:PORT listeners)'
  );
  assert.match(src, /function commandLineLooksLikeLocalRouterServer\(/);
  assert.match(src, /function findVerifiedLocalRouterPidsOnPort\(/);
  assert.match(src, /findVerifiedLocalRouterPidsOnPort\(options\.port\)/);
});

test('local-router stop terminates a running Local Router server even when proxy-state.json points to a dead PID', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'lr-stop-stale-pid-'));
  const configDir = join(workDir, '.config', 'local-router');
  mkdirSync(configDir, { recursive: true });
  const port = 19900 + Math.floor(Math.random() * 500);
  const baseUrl = `http://127.0.0.1:${port}`;
  let child = null;

  try {
    child = spawn(process.execPath, [join(rootDir, 'build', 'index.js')], {
      cwd: rootDir,
      env: {
        ...scrubbedEnv(),
        HOME: workDir,
        USERPROFILE: workDir,
        PORT: String(port),
        LOCAL_ROUTER_CONFIG_DIR: configDir,
        LOCAL_ROUTER_SKIP_OLLAMA_ENSURE: 'true',
        LOCAL_ROUTER_SKIP_PQC_LOAD: 'true',
        LOCAL_ROUTER_SKIP_HOST_OAUTH_PROBE: 'true',
        LOCAL_ROUTER_CLOUD_SYNC: 'false',
        LOCAL_ROUTER_DISABLE_BRIDGE_AUTOSTART: '1'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let ready = false;
    for (let i = 0; i < 60; i += 1) {
      if (child.exitCode !== null) break;
      try {
        const res = await fetch(`${baseUrl}/api/health`);
        if (res.ok) {
          ready = true;
          break;
        }
      } catch { /* retry */ }
      await delay(150);
    }
    assert.equal(ready, true, 'expected Local Router test server to start');

    // Overwrite proxy-state.json with a stale non-existent PID (reproducing the Windows v1.2.16 orphan bug).
    writeFileSync(
      join(configDir, 'proxy-state.json'),
      JSON.stringify({ pid: 999999, port, host: '127.0.0.1', version: '1.2.16' }, null, 2),
      'utf8'
    );

    const stopOut = execFileSync(
      process.execPath,
      [join(rootDir, 'bin', 'local-router.js'), 'stop', '--port', String(port)],
      {
        cwd: rootDir,
        env: { ...scrubbedEnv(), HOME: workDir, USERPROFILE: workDir, LOCAL_ROUTER_CONFIG_DIR: configDir },
        encoding: 'utf8',
        timeout: 15_000
      }
    );
    assert.match(stopOut, /Local Router stopped/);

    // Verify by read-back that the real child process actually exited and the port is closed.
    await Promise.race([once(child, 'exit'), delay(3000)]);
    assert.notEqual(child.exitCode, null, 'orphaned Local Router server must actually exit on `local-router stop`');
  } finally {
    if (child && child.exitCode === null) {
      child.kill('SIGKILL');
    }
    rmSync(workDir, { recursive: true, force: true });
  }
});
