import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const guiUpdater = require('../bin/lib/gui-updater.js');

function generateMinisignTestKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  const rawPub = spkiDer.subarray(spkiDer.length - 32);
  const keyId = crypto.randomBytes(8);
  const pubPayload = Buffer.concat([Buffer.from('Ed', 'ascii'), keyId, rawPub]);
  const pubText = `untrusted comment: minisign public key: test\n${pubPayload.toString('base64')}\n`;
  return {
    publicKey,
    privateKey,
    keyId,
    base64Pubkey: Buffer.from(pubText, 'utf8').toString('base64')
  };
}

function signMinisignBuffer(dataBuf, keypair, { prehash = true, trustedComment = 'timestamp:1795962452\tfile:test.tar.gz' } = {}) {
  const alg = prehash ? 'ED' : 'Ed';
  const payload = prehash ? crypto.createHash('blake2b512').update(dataBuf).digest() : dataBuf;
  const sig = crypto.sign(null, payload, keypair.privateKey);
  const sigLine = Buffer.concat([Buffer.from(alg, 'ascii'), keypair.keyId, sig]).toString('base64');
  const globalSig = crypto.sign(null, Buffer.concat([sig, Buffer.from(trustedComment, 'utf8')]), keypair.privateKey);
  const sigText = [
    'untrusted comment: signature from test secret key',
    sigLine,
    `trusted comment: ${trustedComment}`,
    globalSig.toString('base64')
  ].join('\n') + '\n';
  return Buffer.from(sigText, 'utf8').toString('base64');
}

test('embedded tauri.conf.json minisign public key parses cleanly', () => {
  const cfg = guiUpdater.loadUpdaterConfig(path.resolve('.'));
  assert.match(cfg.manifestUrl, /^https:\/\//);
  const parsed = guiUpdater.parseMinisignPublicKey(cfg.pubkey);
  assert.equal(parsed.sigAlg, 'Ed');
  assert.equal(parsed.keyId.length, 8);
  assert.equal(parsed.rawPub.length, 32);
});

test('verifyMinisignSignature verifies Ed and prehashed ED signatures and fails closed on tampering', () => {
  const kp = generateMinisignTestKeypair();
  const otherKp = generateMinisignTestKeypair();
  const payload = Buffer.from('local-router signed release archive payload');

  // Prehashed ED (Tauri default)
  const edPrehashSig = signMinisignBuffer(payload, kp, { prehash: true });
  const okPrehash = guiUpdater.verifyMinisignSignature(payload, edPrehashSig, kp.base64Pubkey);
  assert.equal(okPrehash.ok, true);
  assert.equal(okPrehash.sigAlg, 'ED');

  // Legacy pure Ed
  const edSig = signMinisignBuffer(payload, kp, { prehash: false });
  const okPure = guiUpdater.verifyMinisignSignature(payload, edSig, kp.base64Pubkey);
  assert.equal(okPure.ok, true);
  assert.equal(okPure.sigAlg, 'Ed');

  // Tampered payload fails closed
  const tampered = Buffer.from('local-router TAMPERED release archive payload');
  const failTamper = guiUpdater.verifyMinisignSignature(tampered, edPrehashSig, kp.base64Pubkey);
  assert.equal(failTamper.ok, false);
  assert.equal(failTamper.reason, 'invalid_signature');

  // Wrong key fails closed with key_id_mismatch
  const failWrongKey = guiUpdater.verifyMinisignSignature(payload, edPrehashSig, otherKp.base64Pubkey);
  assert.equal(failWrongKey.ok, false);
  assert.equal(failWrongKey.reason, 'key_id_mismatch');

  // Tampered trusted comment fails closed on global signature
  const rawSigText = Buffer.from(edPrehashSig, 'base64').toString('utf8').replace('file:test.tar.gz', 'file:evil.tar.gz');
  const tamperedCommentSig = Buffer.from(rawSigText, 'utf8').toString('base64');
  const failGlobal = guiUpdater.verifyMinisignSignature(payload, tamperedCommentSig, kp.base64Pubkey);
  assert.equal(failGlobal.ok, false);
  assert.equal(failGlobal.reason, 'invalid_global_signature');
});

test('compareSemver orders release versions deterministically', () => {
  assert.equal(guiUpdater.compareSemver('1.2.3', '1.2.6'), -1);
  assert.equal(guiUpdater.compareSemver('v1.2.6', '1.2.6'), 0);
  assert.equal(guiUpdater.compareSemver('1.3.0', '1.2.9'), 1);
  assert.equal(guiUpdater.compareSemver('1.2.6-rc.1', '1.2.6'), -1);
});

test('assertAllowedDownloadUrl rejects non-HTTPS URLs unless loopback override is explicit', () => {
  assert.equal(
    guiUpdater.assertAllowedDownloadUrl('https://local-router.com/updates/latest.json'),
    'https://local-router.com/updates/latest.json'
  );
  assert.throws(
    () => guiUpdater.assertAllowedDownloadUrl('http://example.com/updates/latest.json'),
    /Refusing non-HTTPS/
  );
  assert.throws(
    () => guiUpdater.assertAllowedDownloadUrl('http://127.0.0.1:9999/latest.json'),
    /Refusing non-HTTPS/
  );
  assert.equal(
    guiUpdater.assertAllowedDownloadUrl('http://127.0.0.1:9999/latest.json', { allowLoopbackHttp: true }),
    'http://127.0.0.1:9999/latest.json'
  );
});

test('selectManifestPlatform resolves platform entries across macOS, Windows, and Linux', () => {
  const manifest = {
    version: '1.2.6',
    platforms: {
      'darwin-aarch64': { url: 'https://example.com/mac.app.tar.gz', signature: 'sig-mac' },
      'windows-x86_64-nsis': { url: 'https://example.com/win-setup.exe', signature: 'sig-win' },
      'linux-x86_64': { url: 'https://example.com/linux.deb', signature: 'sig-linux' }
    }
  };
  assert.equal(guiUpdater.selectManifestPlatform(manifest, 'darwin', 'arm64').key, 'darwin-aarch64');
  assert.equal(guiUpdater.selectManifestPlatform(manifest, 'win32', 'x64').key, 'windows-x86_64-nsis');
  assert.equal(guiUpdater.selectManifestPlatform(manifest, 'linux', 'x64').key, 'linux-x86_64');
});

test('updateDesktopGui verifies signed macOS bundle, swaps atomically, and rejects tampered artifacts', { skip: process.platform !== 'darwin' }, async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-cli-gui-test-'));
  const kp = generateMinisignTestKeypair();

  function makeFakeApp(rootDir, version, bundleId = 'com.nbiish.localrouter') {
    const appDir = path.join(rootDir, 'Local Router.app');
    fs.mkdirSync(path.join(appDir, 'Contents', 'MacOS'), { recursive: true });
    fs.writeFileSync(
      path.join(appDir, 'Contents', 'Info.plist'),
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>${bundleId}</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
</dict></plist>`,
      'utf8'
    );
    fs.writeFileSync(path.join(appDir, 'Contents', 'MacOS', 'local-router'), `#!/bin/sh\necho ${version}\n`, { mode: 0o755 });
    return appDir;
  }

  let server;
  try {
    const installedDir = path.join(tmpRoot, 'installed');
    const installedApp = makeFakeApp(installedDir, '1.2.3');

    const newSrcDir = path.join(tmpRoot, 'new-src');
    makeFakeApp(newSrcDir, '1.2.6');
    const tarPath = path.join(tmpRoot, 'Local.Router_universal.app.tar.gz');
    execFileSync('tar', ['-czf', tarPath, '-C', newSrcDir, 'Local Router.app']);
    const tarBytes = fs.readFileSync(tarPath);
    const validSig = signMinisignBuffer(tarBytes, kp, { prehash: true });

    let serveTampered = false;
    server = http.createServer((req, res) => {
      const base = `http://127.0.0.1:${server.address().port}`;
      if (req.url === '/latest.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          version: '1.2.6',
          platforms: {
            'darwin-aarch64': { url: `${base}/asset.tar.gz`, signature: validSig },
            'darwin-x86_64': { url: `${base}/asset.tar.gz`, signature: validSig }
          }
        }));
        return;
      }
      if (req.url === '/asset.tar.gz') {
        res.writeHead(200, { 'Content-Type': 'application/gzip' });
        res.end(serveTampered ? Buffer.concat([tarBytes, Buffer.from('corrupt')]) : tarBytes);
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const manifestUrl = `http://127.0.0.1:${server.address().port}/latest.json`;

    // 1. Tampered archive must fail closed without touching installed 1.2.3 app
    serveTampered = true;
    await assert.rejects(
      () => guiUpdater.updateDesktopGui({
        manifestUrl,
        pubkey: kp.base64Pubkey,
        platform: 'darwin',
        arch: process.arch,
        macCandidates: [installedApp],
        quitAndRelaunch: false,
        log: () => {}
      }),
      /signature verification failed/
    );
    assert.equal(guiUpdater.inspectMacOsAppBundle(installedApp).version, '1.2.3');

    // 2. Valid signed archive updates 1.2.3 -> 1.2.6 cleanly
    serveTampered = false;
    const res = await guiUpdater.updateDesktopGui({
      manifestUrl,
      pubkey: kp.base64Pubkey,
      platform: 'darwin',
      arch: process.arch,
      macCandidates: [installedApp],
      quitAndRelaunch: false,
      log: () => {}
    });
    assert.equal(res.status, 'updated');
    assert.equal(res.updated, true);
    assert.equal(res.installedVersion, '1.2.6');
    assert.equal(guiUpdater.inspectMacOsAppBundle(installedApp).version, '1.2.6');

    // 3. Re-running reports up-to-date without re-downloading
    const second = await guiUpdater.updateDesktopGui({
      manifestUrl,
      pubkey: kp.base64Pubkey,
      platform: 'darwin',
      arch: process.arch,
      macCandidates: [installedApp],
      quitAndRelaunch: false,
      log: () => {}
    });
    assert.equal(second.status, 'up-to-date');
    assert.equal(second.updated, false);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('local-router CLI documents update flags and rejects mutually exclusive --no-gui --gui-only', () => {
  const help = spawnSync(process.execPath, ['bin/local-router.js', '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /local-router update \[--no-gui \| --gui-only\] \[--force-gui\]/);

  const conflict = spawnSync(process.execPath, ['bin/local-router.js', 'update', '--no-gui', '--gui-only'], { encoding: 'utf8' });
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /Cannot combine --no-gui and --gui-only/);
});

test('local-router CLI delegates account pair --code to localrouter.js and setup-platform symlinks cleanly', () => {
  const help = spawnSync(process.execPath, ['bin/local-router.js', '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /local-router account <status\|pair\|refresh\|unpair>/);

  const pair = spawnSync(process.execPath, ['bin/local-router.js', 'account', 'pair', '--code', 'invalid_prefix'], { encoding: 'utf8' });
  assert.equal(pair.status, 1);
  assert.doesNotMatch(pair.stderr + pair.stdout, /Unknown option: --code/);
  assert.match(pair.stderr + pair.stdout, /pairingCode must start with lrp_/);

  const setupSrc = fs.readFileSync('scripts/setup-platform.mjs', 'utf8');
  assert.match(setupSrc, /b === "localrouter" \? path\.join\(binDir, "localrouter\.js"\)/);
});
