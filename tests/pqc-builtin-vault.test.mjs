import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const repoRoot = path.resolve(import.meta.dirname, '..');
const {
  BUILTIN_PQC_ALGORITHM,
  BUILTIN_PQC_ENGINE_NAME,
  canBuiltinEngineHandleDir,
  deleteBuiltinPqcEntries,
  ensureBuiltinPqcKeypair,
  listBuiltinPqcNames,
  readBuiltinPqcEntries,
  setBuiltinPqcEntries,
  verifyBuiltinPqcBundle
} = await import('../build/pqc-builtin-engine.js');

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(full));
    else results.push(full);
  }
  return results;
}

async function waitForReady(baseUrl, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/version`);
      if (res.ok) return;
    } catch {
      // still starting
    }
    await delay(250);
  }
  throw new Error(`Server at ${baseUrl} did not become ready within ${timeoutMs}ms`);
}

function makeDummyToken(label) {
  return ['lr', 'sample', label, '0000', '1111', '2222'].join('-');
}

function minimalPathOnlyNode() {
  const nodeDir = path.dirname(process.execPath);
  if (process.platform === 'win32') {
    const sysRoot = process.env.SystemRoot || 'C:\\Windows';
    return `${nodeDir};${sysRoot}\\System32;${sysRoot}`;
  }
  return `${nodeDir}:/usr/bin:/bin`;
}

test('built-in FIPS 203 ML-KEM-768 engine encrypts, preserves foreign entries, writes zero plaintext, and fails closed on tamper', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-builtin-pqc-unit-'));
  const storeDir = path.join(root, 'pqc-store');
  try {
    assert.deepEqual(canBuiltinEngineHandleDir(storeDir), { ok: true, mode: 'fresh' });

    const valA = makeDummyToken('provider-alpha');
    const valB = makeDummyToken('provider-beta');
    const foreignVal = makeDummyToken('foreign-tool');

    const res1 = setBuiltinPqcEntries(storeDir, {
      LOCALROUTER_ZAI_API_KEY: valA,
      OTHER_TOOL_CRED: foreignVal
    });
    assert.equal(res1.count, 2);
    assert.equal(res1.added, 2);
    assert.equal(res1.updated, 0);
    assert.deepEqual(canBuiltinEngineHandleDir(storeDir), { ok: true, mode: 'existing' });

    // Confirm POSIX 0600 permissions on secret artifacts
    if (process.platform !== 'win32') {
      for (const fname of ['machine.kek', 'private.key.enc', 'recipient.pub', 'secrets.bundle.json']) {
        const mode = fs.statSync(path.join(storeDir, fname)).mode & 0o777;
        assert.equal(mode, 0o600, `${fname} must have 0600 permissions`);
      }
    }

    // Confirm ZERO plaintext values appear anywhere on disk
    for (const file of walkFiles(storeDir)) {
      const raw = fs.readFileSync(file, 'utf8');
      assert.equal(raw.includes(valA), false, `${path.basename(file)} must not contain plaintext valA`);
      assert.equal(raw.includes(foreignVal), false, `${path.basename(file)} must not contain plaintext foreignVal`);
    }

    // Round-trip read + verify + list
    const read1 = readBuiltinPqcEntries(storeDir);
    assert.equal(read1.LOCALROUTER_ZAI_API_KEY, valA);
    assert.equal(read1.OTHER_TOOL_CRED, foreignVal);
    assert.deepEqual(listBuiltinPqcNames(storeDir), ['LOCALROUTER_ZAI_API_KEY', 'OTHER_TOOL_CRED']);
    const verified = verifyBuiltinPqcBundle(storeDir);
    assert.equal(verified.valid, true);
    assert.equal(verified.engine, BUILTIN_PQC_ENGINE_NAME);
    assert.equal(verified.alg, 'ML-KEM-768');
    assert.equal(verified.count, 2);

    // Upsert preserves foreign tool entry + creates backup
    const res2 = setBuiltinPqcEntries(storeDir, { LOCALROUTER_DEEPSEEK_API_KEY: valB });
    assert.equal(res2.count, 3);
    assert.ok(res2.backupPath && fs.existsSync(res2.backupPath), 'previous bundle backed up before replace');
    const read2 = readBuiltinPqcEntries(storeDir);
    assert.equal(read2.LOCALROUTER_ZAI_API_KEY, valA);
    assert.equal(read2.LOCALROUTER_DEEPSEEK_API_KEY, valB);
    assert.equal(read2.OTHER_TOOL_CRED, foreignVal);

    // Delete removes only requested names
    const delRes = deleteBuiltinPqcEntries(storeDir, ['LOCALROUTER_ZAI_API_KEY']);
    assert.deepEqual(delRes.deleted, ['LOCALROUTER_ZAI_API_KEY']);
    assert.deepEqual(listBuiltinPqcNames(storeDir), ['LOCALROUTER_DEEPSEEK_API_KEY', 'OTHER_TOOL_CRED']);

    // Input hygiene guards: refuse shell-quoted values and invalid key names
    assert.throws(
      () => setBuiltinPqcEntries(storeDir, { LOCALROUTER_ZAI_API_KEY: "'quoted'" }),
      /shell-quoted/i
    );
    assert.throws(
      () => setBuiltinPqcEntries(storeDir, { 'bad-key-name': valA }),
      /Invalid secret name/i
    );

    // Tampered ciphertext fails closed
    const bundlePath = path.join(storeDir, 'secrets.bundle.json');
    const goodRaw = fs.readFileSync(bundlePath, 'utf8');
    const parsed = JSON.parse(goodRaw);
    const tampered = structuredClone(parsed);
    const ctBuf = Buffer.from(tampered.data.ciphertext_b64, 'base64');
    ctBuf[0] ^= 0xff;
    tampered.data.ciphertext_b64 = ctBuf.toString('base64');
    fs.writeFileSync(bundlePath, JSON.stringify(tampered, null, 2), { mode: 0o600 });
    assert.throws(() => readBuiltinPqcEntries(storeDir));
    assert.equal(verifyBuiltinPqcBundle(storeDir).valid, false);

    // Tampered AAD fails closed
    const tamperedAad = structuredClone(parsed);
    tamperedAad.keywrap.aad = 'pqc-secrets:v1:tampered';
    fs.writeFileSync(bundlePath, JSON.stringify(tamperedAad, null, 2), { mode: 0o600 });
    assert.throws(() => readBuiltinPqcEntries(storeDir));

    // Restore good bundle and test vault.pqc non-interference guard
    fs.writeFileSync(bundlePath, goodRaw, { mode: 0o600 });
    assert.equal(verifyBuiltinPqcBundle(storeDir).valid, true);
    fs.writeFileSync(path.join(storeDir, 'vault.pqc'), '{"version":1}\n', { mode: 0o600 });
    const vaultCheck = canBuiltinEngineHandleDir(storeDir);
    assert.equal(vaultCheck.ok, false);
    assert.equal(vaultCheck.reason, 'vault_pqc');
    assert.throws(() => readBuiltinPqcEntries(storeDir), /vault\.pqc/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('built-in FIPS 203 engine is byte-for-byte interoperable with external pqc_secrets.py', {
  skip: (() => {
    const enginePy = path.join(repoRoot, '.agents', 'skills', 'pqc-secrets', 'scripts', 'pqc_secrets.py');
    if (!fs.existsSync(enginePy)) return 'pqc_secrets.py not present';
    const uv = spawnSync('uv', ['--version'], { encoding: 'utf8' });
    return uv.status === 0 ? false : 'uv unavailable';
  })()
}, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-builtin-pqc-interop-'));
  const storeDir = path.join(root, 'store');
  const enginePy = path.join(repoRoot, '.agents', 'skills', 'pqc-secrets', 'scripts', 'pqc_secrets.py');
  try {
    const nodeVal = makeDummyToken('node-origin');
    const pyVal = makeDummyToken('python-origin');

    // 1. Keygen + encrypt with built-in Node engine, decrypt with pqc_secrets.py
    ensureBuiltinPqcKeypair(storeDir);
    setBuiltinPqcEntries(storeDir, { LOCALROUTER_ZAI_API_KEY: nodeVal });

    const pyEnv = {
      ...process.env,
      PQC_CONFIG_DIR: storeDir,
      PQC_USE_KEYCHAIN: 'false',
      PQC_STORE_ISOLATED: '1'
    };
    const pyExport = spawnSync('uv', ['run', enginePy, 'export', '--json'], { encoding: 'utf8', env: pyEnv, timeout: 120000 });
    assert.equal(pyExport.status, 0, `pqc_secrets.py export failed: ${pyExport.stderr}`);
    const pyParsed = JSON.parse(pyExport.stdout);
    assert.equal(pyParsed.secrets.LOCALROUTER_ZAI_API_KEY, nodeVal);

    // 2. Mutate with pqc_secrets.py, decrypt with built-in Node engine
    const pySet = spawnSync('uv', ['run', enginePy, 'set', `LOCALROUTER_DEEPSEEK_API_KEY=${pyVal}`], { encoding: 'utf8', env: pyEnv, timeout: 120000 });
    assert.equal(pySet.status, 0, `pqc_secrets.py set failed: ${pySet.stderr}`);
    const nodeEntries = readBuiltinPqcEntries(storeDir);
    assert.equal(nodeEntries.LOCALROUTER_ZAI_API_KEY, nodeVal);
    assert.equal(nodeEntries.LOCALROUTER_DEEPSEEK_API_KEY, pyVal);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('local-router secrets CLI manages built-in PQC vault without any external binary', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-cli-secrets-'));
  const storeDir = path.join(root, 'pqc');
  const cliPath = path.join(repoRoot, 'bin', 'local-router.js');
  const env = {
    ...process.env,
    HOME: root,
    USERPROFILE: root,
    PQC_CONFIG_DIR: storeDir,
    PQC_USE_KEYCHAIN: 'false',
    PATH: minimalPathOnlyNode()
  };
  delete env.PQC_SECRETS_BIN;

  try {
    const val = makeDummyToken('cli-vault');
    const st0 = spawnSync(process.execPath, [cliPath, 'secrets', 'status', '--json'], { encoding: 'utf8', env });
    assert.equal(st0.status, 0, st0.stderr);
    const info0 = JSON.parse(st0.stdout);
    assert.equal(info0.engine, BUILTIN_PQC_ENGINE_NAME);
    assert.equal(info0.algorithm, BUILTIN_PQC_ALGORITHM);
    assert.equal(info0.zeroPlaintext, true);

    const setRes = spawnSync(process.execPath, [cliPath, 'secrets', 'set', '--stdin', '--json'], {
      encoding: 'utf8',
      env,
      input: `LOCALROUTER_ZAI_API_KEY=${val}\n`
    });
    assert.equal(setRes.status, 0, setRes.stderr);
    assert.equal(setRes.stdout.includes(val), false, 'CLI must never echo secret values');

    const listRes = spawnSync(process.execPath, [cliPath, 'secrets', 'list', '--json'], { encoding: 'utf8', env });
    assert.equal(listRes.status, 0, listRes.stderr);
    assert.deepEqual(JSON.parse(listRes.stdout).names, ['LOCALROUTER_ZAI_API_KEY']);

    const verifyRes = spawnSync(process.execPath, [cliPath, 'secrets', 'verify', '--json'], { encoding: 'utf8', env });
    assert.equal(verifyRes.status, 0, verifyRes.stderr);
    assert.equal(JSON.parse(verifyRes.stdout).valid, true);

    const delRes = spawnSync(process.execPath, [cliPath, 'secrets', 'del', 'LOCALROUTER_ZAI_API_KEY', '--json'], { encoding: 'utf8', env });
    assert.equal(delRes.status, 0, delRes.stderr);
    assert.deepEqual(JSON.parse(delRes.stdout).deleted, ['LOCALROUTER_ZAI_API_KEY']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('server with ZERO external pqc-secrets binary persists keys PQC-encrypted and preserves a 21-model fallback chain across export, import, and restart', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-standalone-pqc-21-'));
  const homeDir = path.join(root, 'home');
  const workDir = path.join(root, 'runtime');
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });

  // Prefer the packaged desktop bundle when present so release builds also
  // exercise the exact self-contained CJS artifact; fall back to build/index.js.
  const desktopBundle = path.join(repoRoot, 'src-tauri', 'resources', 'server', 'local-router-server.cjs');
  const entry = fs.existsSync(desktopBundle) ? desktopBundle : path.join(repoRoot, 'build', 'index.js');

  const port = String(19200 + Math.floor(Math.random() * 500));
  const baseUrl = `http://127.0.0.1:${port}`;

  // Clean env with NO external pqc-secrets binary reachable and NO ambient keys.
  const childEnv = {
    HOME: homeDir,
    USERPROFILE: homeDir,
    APPDATA: path.join(homeDir, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(homeDir, 'AppData', 'Local'),
    PATH: minimalPathOnlyNode(),
    PORT: port,
    PQC_USE_KEYCHAIN: 'false',
    PQC_STORE_ISOLATED: '1',
    LOCAL_ROUTER_PQC_SCAN_WSL: '0',
    LOCAL_ROUTER_WATCH_SETTINGS: 'false'
  };
  if (process.platform === 'win32' && process.env.SystemRoot) {
    childEnv.SystemRoot = process.env.SystemRoot;
  }

  // Exact 21-step mixed-tier chain shape (using sanitized example custom slug)
  const expected21Models = [
    'openrouter-muse-ember-1.1-free',
    'openrouter-glm-latest-free',
    'zenmux-glm-5.3-free',
    'zai-glm-5.4',
    'xiaomi-mimo-mimo-v2.6-pro',
    'opencode-zen-hy4-flash-free',
    'opencode-zen-deepseek-v4.1-flash-free',
    'modal-example-ep-deepseek-v4-1-flash-1214-server.us-west.modal.direct',
    'cursor-deepseek-v41-flash-1017',
    'kilo-deepseek-deepseek-v4.1-flash-1214-paid',
    'nebius-deepseek-v4.1-flash-1017',
    'opencode-zen-glm-5.3-flash',
    'cline-deepseek-deepseek-chat-paid',
    'deepseek-flash',
    'wafer-ai-deepseek-v4.1-flash-1214',
    'nous-portal-deepseek-v4.1-flash-1214-batch',
    'openrouter-deepseek-v4.1-flash-1214-batch',
    'zenmux-deepseek-v4.1-flash',
    'kilo-openrouter-free',
    'kilo-thinkingmachines-inkling-small-free-paid',
    'openrouter-nemotron-3.5-super-vl-free'
  ];

  const zaiVal = makeDummyToken('zai-standalone');
  const deepseekVal = makeDummyToken('deepseek-standalone');

  let server;
  const startServer = async () => {
    const proc = spawn(process.execPath, [entry], {
      cwd: workDir,
      env: childEnv,
      stdio: 'ignore'
    });
    await waitForReady(baseUrl);
    return proc;
  };
  const stopServer = async (proc) => {
    if (!proc || proc.killed) return;
    proc.kill('SIGTERM');
    await Promise.race([
      new Promise((resolve) => proc.once('exit', resolve)),
      delay(3000).then(() => {
        try { proc.kill('SIGKILL'); } catch { /* ignore */ }
      })
    ]);
    await delay(150);
  };

  try {
    // ── Boot 1: Fresh install, zero external pqc-secrets binary ──
    server = await startServer();

    const status0 = await (await fetch(`${baseUrl}/api/pqc/status`)).json();
    assert.equal(status0.ok, true);
    assert.equal(status0.builtinEngine?.available, true);
    assert.equal(status0.builtinEngine?.zeroPlaintext, true);
    assert.equal(status0.lastError, null, 'fresh install must NEVER report pqc-secrets binary not found');

    const custody0 = await (await fetch(`${baseUrl}/api/pqc/custody`)).json();
    assert.equal(custody0.localKeyStore?.available, true);
    assert.equal(custody0.localKeyStore?.zeroPlaintext, true);

    // Save two provider API keys via HTTP API
    const saveZai = await (await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'zai', apiKey: zaiVal })
    })).json();
    assert.equal(saveZai.success, true);
    assert.equal(saveZai.persisted, true, `zai key must persist via built-in PQC vault: ${JSON.stringify(saveZai)}`);
    assert.equal(saveZai.pqcEngine, BUILTIN_PQC_ENGINE_NAME);

    const saveDeepseek = await (await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'deepseek', apiKey: deepseekVal })
    })).json();
    assert.equal(saveDeepseek.success, true);
    assert.equal(saveDeepseek.persisted, true);

    // Scan entire temp HOME: ZERO plaintext API key bytes anywhere on disk
    const diskFiles = walkFiles(homeDir);
    assert.ok(diskFiles.some((f) => f.endsWith('secrets.bundle.json')), 'encrypted secrets.bundle.json must exist');
    for (const file of diskFiles) {
      const raw = fs.readFileSync(file, 'utf8');
      assert.equal(raw.includes(zaiVal), false, `disk file ${path.basename(file)} must NOT contain plaintext zai key`);
      assert.equal(raw.includes(deepseekVal), false, `disk file ${path.basename(file)} must NOT contain plaintext deepseek key`);
    }

    // Save exact 21-model fallback chain
    const saveChainRes = await fetch(`${baseUrl}/api/fallback-models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'fallback-models', models: expected21Models })
    });
    assert.equal(saveChainRes.status, 200);

    // Export chain and verify exact 21-model order
    const exported = await (await fetch(`${baseUrl}/api/config/fallback/export`)).json();
    assert.equal(exported.success, true);
    const parsedExport = JSON.parse(exported.config);
    assert.deepEqual(parsedExport.fallbackModelsText.split('\n'), expected21Models);

    // Reset chain, then import from exported JSON bundle (dry-run + apply)
    assert.equal((await fetch(`${baseUrl}/api/router-settings`, { method: 'DELETE' })).status, 200);
    const dryImport = await (await fetch(`${baseUrl}/api/config/fallback/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: exported.config, dryRun: true })
    })).json();
    assert.equal(dryImport.success, true);
    assert.equal(dryImport.dryRun, true);
    assert.equal(dryImport.diff.chainAdded.length, 21);

    const applyImport = await (await fetch(`${baseUrl}/api/config/fallback/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: exported.config, dryRun: false })
    })).json();
    assert.equal(applyImport.success, true);
    assert.equal(applyImport.dryRun, false);

    // ── Boot 2: Cold restart — verify PQC keys AND 21-model order survive verbatim ──
    await stopServer(server);
    server = await startServer();

    const status2 = await (await fetch(`${baseUrl}/api/pqc/status`)).json();
    assert.equal(status2.bundleLoaded, true, 'PQC bundle must reload cleanly on boot without external binary');
    assert.equal(status2.lastError, null);
    const loadedNames2 = status2.loadedProviders.map((p) => p.provider);
    assert.ok(loadedNames2.includes('zai'), `zai must reload from built-in PQC vault: ${loadedNames2}`);
    assert.ok(loadedNames2.includes('deepseek'), `deepseek must reload from built-in PQC vault: ${loadedNames2}`);

    const settings2 = await (await fetch(`${baseUrl}/api/router-settings`)).json();
    assert.deepEqual(
      String(settings2.fallbackModelsText || '').trim().split('\n'),
      expected21Models,
      '21-model authored fallback order must survive restart verbatim without tier reordering'
    );
    const export2 = await (await fetch(`${baseUrl}/api/config/fallback/export`)).json();
    assert.deepEqual(JSON.parse(export2.config).fallbackModelsText.split('\n'), expected21Models);

    // Delete one key and verify Boot 3 reflects deletion while preserving remaining key
    const delRes = await fetch(`${baseUrl}/api/keys/zai`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    await stopServer(server);
    server = await startServer();

    const status3 = await (await fetch(`${baseUrl}/api/pqc/status`)).json();
    const loadedNames3 = status3.loadedProviders.map((p) => p.provider);
    assert.equal(loadedNames3.includes('zai'), false, 'deleted key must stay removed after restart');
    assert.ok(loadedNames3.includes('deepseek'), 'remaining key must persist across restart');
  } finally {
    await stopServer(server);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
