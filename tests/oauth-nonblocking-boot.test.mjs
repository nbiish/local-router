/**
 * tests/oauth-nonblocking-boot.test.mjs — regression guard ensuring host
 * Antigravity/Cursor SQLite OAuth probes never run synchronously before
 * `app.listen()` or block the main Node.js event loop (e.g. when macOS App Data
 * TCC prompts for `~/Library/Application Support/Cursor/.../state.vscdb`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const rootDir = resolve(__dirname, '..');

test('loadPqcSecrets() never calls synchronous host OAuth SQLite probes before app.listen()', () => {
  const src = readFileSync(join(rootDir, 'src', 'index.ts'), 'utf8');
  const fnStart = src.indexOf('function loadPqcSecrets(): void {');
  assert.notEqual(fnStart, -1, 'expected loadPqcSecrets() in src/index.ts');
  const fnEnd = src.indexOf('\nfunction reportMissingProviders()', fnStart);
  assert.notEqual(fnEnd, -1, 'expected reportMissingProviders() after loadPqcSecrets()');
  const body = src.slice(fnStart, fnEnd);

  assert.equal(
    /detectLocal(Antigravity|Cursor)Session\s*\(/.test(body),
    false,
    'loadPqcSecrets() must not call synchronous detectLocalAntigravitySession/detectLocalCursorSession before app.listen()'
  );
  assert.match(
    src,
    /enableNonBlockingHostOAuthMode\(true\)/,
    'live server startup must enable non-blocking host OAuth mode'
  );
  assert.match(
    src,
    /warmHostOAuthSessionsAsync\(\{\s*log:\s*true\s*\}\)/,
    'live server startup must warm host OAuth sessions asynchronously after app.listen()'
  );
});

test('warmHostOAuthSessionsAsync() reads Cursor state.vscdb on a worker thread and populates non-blocking getOAuthState()', () => {
  const workDir = mkdtempSync(join(tmpdir(), 'lr-oauth-async-test-'));
  try {
    // Seed a real read-only SQLite Cursor state.vscdb with a synthetic JWT.
    const fakeDbPath = join(workDir, 'state.vscdb');
    const expSec = Math.floor(Date.now() / 1000) + 3600;
    const fakePayload = Buffer.from(JSON.stringify({ exp: expSec })).toString('base64url');
    const fakeJwt = `eyJhbGciOiJIUzI1NiJ9.${fakePayload}.sig`;

    const db = new DatabaseSync(fakeDbPath);
    db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT);');
    const insert = db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)');
    insert.run('cursorAuth/accessToken', fakeJwt);
    insert.run('cursorAuth/refreshToken', 'refresh-synthetic-token');
    insert.run('cursorAuth/cachedEmail', 'operator@example.test');
    insert.run('cursorAuth/stripeMembershipType', 'pro');
    db.close();

    // Run in an isolated child process with HOME/USERPROFILE=workDir so
    // OAUTH_STORE_PATH never touches the operator's real machine store.
    const moduleUrl = pathToFileURL(join(rootDir, 'build', 'oauth-providers.js')).href;
    const script = `
      import assert from 'node:assert/strict';
      const mod = await import(${JSON.stringify(moduleUrl)});
      mod.resetHostOAuthCache();
      mod.enableNonBlockingHostOAuthMode(true);

      // Before warming, non-blocking getOAuthState must return immediately without touching disk DBs.
      process.env.LOCAL_ROUTER_SKIP_HOST_OAUTH_PROBE = 'true';
      const t0 = Date.now();
      const before = mod.getOAuthState('cursor');
      assert.equal(before, undefined);
      assert.ok(Date.now() - t0 < 200, 'non-blocking getOAuthState should return immediately');
      delete process.env.LOCAL_ROUTER_SKIP_HOST_OAUTH_PROBE;

      // Warm asynchronously via worker thread against our synthetic SQLite DB.
      const result = await mod.warmHostOAuthSessionsAsync({
        log: false,
        force: true,
        timeoutMs: 10_000,
        antigravityCandidatePaths: [${JSON.stringify(join(workDir, 'missing-ag.vscdb'))}],
        cursorCandidatePaths: [${JSON.stringify(fakeDbPath)}]
      });

      assert.equal(result.antigravity, null);
      assert.ok(result.cursor, 'expected Cursor session hydrated from worker thread');
      assert.equal(result.cursor.accessToken, ${JSON.stringify(fakeJwt)});
      assert.equal(result.cursor.accountLabel, 'operator@example.test (pro)');

      const after = mod.getOAuthState('cursor');
      assert.ok(after, 'non-blocking getOAuthState should now return hydrated Cursor session');
      assert.equal(after.accessToken, ${JSON.stringify(fakeJwt)});
      console.log('ASYNC_OAUTH_OK');
    `;

    const env = { ...process.env, HOME: workDir, USERPROFILE: workDir };
    delete env.CURSOR_API_KEY;
    delete env.CURSOR_TOKEN;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: rootDir,
      env,
      encoding: 'utf8',
      timeout: 20_000
    });
    assert.match(out, /ASYNC_OAUTH_OK/);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});
