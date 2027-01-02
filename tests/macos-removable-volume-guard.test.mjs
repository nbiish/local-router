import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const {
  defaultChildPathEnv,
  isPathOnMacRemovableVolumeNoTraverse,
  stripMacRemovablePathEntries
} = await import('../build/pqc-bin-path.js');
const bridge = await import('../build/cli-subscription-bridge.js');

function makeExecutableScript(dir, name, jsSource) {
  const filePath = path.join(dir, name);
  fs.writeFileSync(filePath, `#!/usr/bin/env node\n${jsSource}\n`, { encoding: 'utf8', mode: 0o755 });
  return filePath;
}

test('isPathOnMacRemovableVolumeNoTraverse detects symlinked ancestors without touching /Volumes', () => {
  const touched = [];
  const symlinks = new Map([
    ['/Users/alice/.gemini', '/Volumes/external-ssd/dotfiles/gemini'],
    ['/Users/alice/miniconda3', '/Volumes/external-ssd/miniconda3'],
    ['/Users/alice/.local/bin/pqc-secrets', '/Volumes/external-ssd/code/local-router/bin/pqc-secrets']
  ]);
  const fakeLstat = (p) => {
    touched.push(p);
    assert.equal(/^\/Volumes(?:\/|$)/i.test(p), false, `must never stat inside /Volumes: ${p}`);
    return { isSymbolicLink: () => symlinks.has(p) };
  };
  const fakeReadlink = (p) => symlinks.get(p);

  assert.equal(
    isPathOnMacRemovableVolumeNoTraverse('/Volumes/external-ssd/bin', { platform: 'darwin', lstat: fakeLstat, readlink: fakeReadlink }),
    true
  );
  assert.equal(
    isPathOnMacRemovableVolumeNoTraverse('/Users/alice/.gemini/antigravity/bin', { platform: 'darwin', lstat: fakeLstat, readlink: fakeReadlink }),
    true
  );
  assert.equal(
    isPathOnMacRemovableVolumeNoTraverse('/Users/alice/miniconda3/bin', { platform: 'darwin', lstat: fakeLstat, readlink: fakeReadlink }),
    true
  );
  assert.equal(
    isPathOnMacRemovableVolumeNoTraverse('/Users/alice/.local/bin/pqc-secrets', { platform: 'darwin', lstat: fakeLstat, readlink: fakeReadlink }),
    true
  );
  assert.equal(
    isPathOnMacRemovableVolumeNoTraverse('/Users/alice/.local/bin/agy', { platform: 'darwin', lstat: fakeLstat, readlink: fakeReadlink }),
    false
  );
  assert.equal(
    isPathOnMacRemovableVolumeNoTraverse('/Users/alice/.gemini/antigravity/bin', { platform: 'linux', lstat: fakeLstat, readlink: fakeReadlink }),
    false
  );
});

test('stripMacRemovablePathEntries and buildIsolatedCliEnv remove /Volumes PATH entries on macOS', () => {
  const symlinks = new Map([
    ['/Users/alice/.gemini', '/Volumes/external-ssd/dotfiles/gemini'],
    ['/Users/alice/miniconda3', '/Volumes/external-ssd/miniconda3']
  ]);
  const fakeLstat = (p) => ({ isSymbolicLink: () => symlinks.has(p) });
  const fakeReadlink = (p) => symlinks.get(p);

  const rawPath = [
    '/Users/alice/.gemini/antigravity/bin',
    '/Users/alice/.local/bin',
    '/Users/alice/miniconda3/bin',
    '/Volumes/external-ssd/tools/bin',
    '/opt/homebrew/bin',
    '/usr/bin'
  ].join(':');

  const cleaned = stripMacRemovablePathEntries(rawPath, {
    platform: 'darwin',
    lstat: fakeLstat,
    readlink: fakeReadlink
  });
  assert.equal(cleaned, '/Users/alice/.local/bin:/opt/homebrew/bin:/usr/bin');

  const env = bridge.buildIsolatedCliEnv('agy', {
    platform: 'darwin',
    baseEnv: { PATH: rawPath, HOME: '/Users/alice' },
    lstat: fakeLstat,
    readlink: fakeReadlink
  });
  assert.equal(env.PATH, '/Users/alice/.local/bin:/opt/homebrew/bin:/usr/bin');

  // Direct /Volumes paths are also stripped by defaultChildPathEnv on darwin
  const pqcPath = defaultChildPathEnv({
    platform: 'darwin',
    homeDir: '/Users/alice',
    env: { PATH: '/Volumes/external-ssd/bin:/opt/homebrew/bin:/usr/bin' }
  });
  assert.equal(pqcPath.includes('/Volumes/'), false);
  assert.equal(pqcPath.includes('/opt/homebrew/bin'), true);
});

test('getSubscriptionUsageSummary({ refresh: false }) performs zero agy spawns once warm across repeated page switches', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-zero-spawn-'));
  const counterFile = path.join(tmpDir, 'spawns.log');
  const prevBin = process.env.LOCAL_ROUTER_AGY_BIN;
  try {
    const mockAgy = makeExecutableScript(tmpDir, 'mock-agy-counter.mjs', `
      import fs from 'node:fs';
      const args = process.argv.slice(2);
      fs.appendFileSync(${JSON.stringify(counterFile)}, args.join(' ') + '\\n');
      if (args[0] === 'login') {
        process.stdout.write('Signed in as alice@example.com\\n');
      } else if (args[0] === 'usage') {
        process.stdout.write(JSON.stringify({
          status: 'SUCCESS',
          command: { name: 'usage', data: { groups: [{ name: 'Gemini Models', buckets: [{ id: 'g5h', window: '5h', remaining_fraction: 0.9 }] }] } }
        }));
      } else if (args[0] === 'models') {
        process.stdout.write('gemini-4-neon-medium\\tGemini Neon (Medium)\\n');
      }
      process.exit(0);
    `);
    process.env.LOCAL_ROUTER_AGY_BIN = mockAgy;
    bridge.resetCliBridgeCaches();

    // First cold load populates caches
    const first = await bridge.getSubscriptionUsageSummary({ refresh: false });
    assert.equal(first.providers.antigravity.authenticated, true);
    assert.equal(first.providers.antigravity.discoveredModelCount, 1);
    const coldSpawns = fs.readFileSync(counterFile, 'utf8').trim().split('\n').filter(Boolean).length;
    assert.equal(coldSpawns, 3, 'cold load populates status, usage, and models once');

    // Jumping back and forth between /config/fallback and /config/providers triggers ZERO spawns
    for (let i = 0; i < 5; i += 1) {
      const cached = await bridge.getSubscriptionUsageSummary({ refresh: false });
      assert.equal(cached.providers.antigravity.authenticated, true);
      assert.equal(cached.providers.antigravity.discoveredModelCount, 1);
    }
    const afterNavSpawns = fs.readFileSync(counterFile, 'utf8').trim().split('\n').filter(Boolean).length;
    assert.equal(afterNavSpawns, coldSpawns, 'repeated passive dashboard navigation must spawn 0 CLI processes');
  } finally {
    if (prevBin === undefined) delete process.env.LOCAL_ROUTER_AGY_BIN;
    else process.env.LOCAL_ROUTER_AGY_BIN = prevBin;
    bridge.resetCliBridgeCaches();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
