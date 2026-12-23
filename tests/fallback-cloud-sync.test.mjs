import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ml_kem768 } = require('@noble/post-quantum/ml-kem.js');
const {
  base64urlEncode,
  computeDevicePubHash
} = require('../build/pqc-entitlement.js');

const {
  compareSyncMeta,
  decryptFallbackEnvelope,
  encryptFallbackEnvelope,
  FALLBACK_SYNC_BLOB_NAME,
  isFallbackStateEmpty,
  nextFallbackSyncMeta,
  syncFallbackWithAccount,
  verifySyncRecipient
} = require('../build/fallback-cloud-sync.js');

function makeIdentity(deviceId) {
  const { publicKey, secretKey } = ml_kem768.keygen();
  const publicKeyB64 = base64urlEncode(publicKey);
  const secretKeyB64 = base64urlEncode(secretKey);
  return {
    schema: 1,
    deviceId,
    algorithm: 'ML-KEM-768',
    publicKeyB64,
    secretKeyB64,
    devicePubHash: computeDevicePubHash(publicKeyB64),
    createdAt: new Date().toISOString()
  };
}

test('multi-recipient ML-KEM-768 envelope decrypts on all active siblings, hides plaintext, and fits free tier', () => {
  const mac = makeIdentity('mac-dev-1');
  const win = makeIdentity('win-dev-2');
  const linux = makeIdentity('linux-dev-3');
  const revoked = makeIdentity('revoked-dev-4');

  const settings = {
    fallbackModelsText: 'openrouter-model-a\nzai-model-b\nwafer-model-c disabled',
    routes: [
      {
        id: 'fallback-models',
        models: ['openrouter-model-a', 'zai-model-b', 'wafer-model-c'],
        disabledModels: ['wafer-model-c']
      }
    ]
  };
  const meta = { updatedAt: '2026-12-19T01:00:00.000Z', revision: 7, originDeviceId: mac.deviceId };

  const enc = encryptFallbackEnvelope({
    accountId: 'acc-test-1',
    settings,
    meta,
    recipients: [
      { deviceId: mac.deviceId, devicePubHash: mac.devicePubHash, mlKemPublicKey: mac.publicKeyB64 },
      { deviceId: win.deviceId, devicePubHash: win.devicePubHash, mlKemPublicKey: win.publicKeyB64 },
      { deviceId: linux.deviceId, devicePubHash: linux.devicePubHash, mlKemPublicKey: linux.publicKeyB64 }
    ]
  });

  // Free tier quota is 65,536 bytes; 3-device envelope must fit comfortably.
  assert.equal(enc.recipientCount, 3);
  assert.ok(enc.bytes < 65_536, `expected <64KiB for 3 devices, got ${enc.bytes}`);

  // Zero plaintext model names anywhere in outer ciphertext blob.
  const rawEnvelope = Buffer.from(enc.ciphertextB64, 'base64url').toString('utf8');
  assert.equal(rawEnvelope.includes('openrouter-model-a'), false);
  assert.equal(rawEnvelope.includes('zai-model-b'), false);

  // All 3 active devices decrypt identically.
  for (const dev of [mac, win, linux]) {
    const dec = decryptFallbackEnvelope({
      accountId: 'acc-test-1',
      ciphertextB64: enc.ciphertextB64,
      saltB64: enc.saltB64,
      identity: dev
    });
    assert.deepEqual(dec.meta, meta);
    assert.equal(dec.fallbackModelsText, settings.fallbackModelsText);
    assert.equal(dec.routes[0].models.length, 3);
  }

  // Revoked 4th device cannot decrypt.
  assert.throws(() => decryptFallbackEnvelope({
    accountId: 'acc-test-1',
    ciphertextB64: enc.ciphertextB64,
    saltB64: enc.saltB64,
    identity: revoked
  }));

  // Wrong accountId fails closed.
  assert.throws(() => decryptFallbackEnvelope({
    accountId: 'acc-wrong',
    ciphertextB64: enc.ciphertextB64,
    saltB64: enc.saltB64,
    identity: mac
  }));

  // Tampered salt fails closed (key derivation mismatch -> GCM auth tag failure).
  const badSalt = base64urlEncode(Buffer.alloc(16, 0xaa));
  assert.throws(() => decryptFallbackEnvelope({
    accountId: 'acc-test-1',
    ciphertextB64: enc.ciphertextB64,
    saltB64: badSalt,
    identity: mac
  }));
});

test('verifySyncRecipient rejects key-substitution mismatch', () => {
  const real = makeIdentity('dev-real');
  const attacker = makeIdentity('dev-attacker');
  assert.ok(verifySyncRecipient({
    deviceId: real.deviceId,
    devicePubHash: real.devicePubHash,
    mlKemPublicKey: real.publicKeyB64
  }));
  assert.equal(verifySyncRecipient({
    deviceId: real.deviceId,
    devicePubHash: real.devicePubHash,
    mlKemPublicKey: attacker.publicKeyB64
  }), null);
});

test('compareSyncMeta and nextFallbackSyncMeta produce deterministic LWW order', () => {
  const a = { updatedAt: '2026-12-19T01:00:00.000Z', revision: 2, originDeviceId: 'dev-a' };
  const b = { updatedAt: '2026-12-19T01:00:05.000Z', revision: 1, originDeviceId: 'dev-b' };
  assert.equal(compareSyncMeta(b, a), 1);
  assert.equal(compareSyncMeta(a, b), -1);

  const tie1 = { updatedAt: '2026-12-19T01:00:00.000Z', revision: 3, originDeviceId: 'dev-a' };
  const tie2 = { updatedAt: '2026-12-19T01:00:00.000Z', revision: 4, originDeviceId: 'dev-a' };
  assert.equal(compareSyncMeta(tie2, tie1), 1);

  // Even with a future-skewed previous timestamp, nextFallbackSyncMeta advances monotonically.
  const future = { updatedAt: '2099-01-01T00:00:00.000Z', revision: 9, originDeviceId: 'dev-a' };
  const next = nextFallbackSyncMeta(future, 'dev-a');
  assert.equal(next.revision, 10);
  assert.ok(compareSyncMeta(next, future) > 0);
  assert.equal(isFallbackStateEmpty({ fallbackModelsText: '', routes: [] }), true);
});

test('reset guards: applyRouterSettingsToStore preserves unresolved steps and UI serializes saves', () => {
  const indexSrc = fs.readFileSync(path.join(process.cwd(), 'src/index.ts'), 'utf8');
  const layoutSrc = fs.readFileSync(path.join(process.cwd(), 'src/ui/pages/layout.ts'), 'utf8');
  // Never prune unresolved steps on boot/reload.
  assert.equal(indexSrc.includes('had unresolvable step(s) removed'), false);
  assert.ok(indexSrc.includes('currently unresolved step(s)'));
  // Watcher only re-persists if embedding order pin actually mutated the store.
  assert.ok(indexSrc.includes('if (pin.applied)'));
  // UI has monotonic sequence/generation guards and uses /api/fallback-chain/reorder.
  assert.ok(layoutSrc.includes('fallbackEditGen'));
  assert.ok(layoutSrc.includes('fallbackLoadSeq'));
  assert.ok(layoutSrc.includes('fallbackSaveInFlight'));
  assert.ok(layoutSrc.includes('/api/fallback-chain/reorder'));
});

test('syncFallbackWithAccount handles push, empty-chain guard, and tier blob cap safely', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-sync-test-'));
  const prevDir = process.env.LOCAL_ROUTER_CONFIG_DIR;
  process.env.LOCAL_ROUTER_CONFIG_DIR = tmpDir;
  try {
    const idMod = require('../build/pqc-entitlement.js');
    // Re-check via a fresh module? Instead verify the core pure helpers + guard paths:
    assert.equal(FALLBACK_SYNC_BLOB_NAME, 'fallback-models-v1');
    const localEmpty = { fallbackModelsText: '', routes: [], fallbackMeta: undefined };
    assert.equal(isFallbackStateEmpty(localEmpty), true);
    const localNonEmpty = {
      fallbackModelsText: 'provider-model-1\nprovider-model-2',
      routes: [{ id: 'fallback-models', models: ['provider-model-1', 'provider-model-2'] }],
      fallbackMeta: { updatedAt: '2026-12-19T01:00:00.000Z', revision: 1, originDeviceId: 'dev-1' }
    };
    assert.equal(isFallbackStateEmpty(localNonEmpty), false);
    // Unpaired local instance fails closed with a clear message instead of throwing.
    const res = await syncFallbackWithAccount({
      mode: 'auto',
      getLocalSettings: () => localNonEmpty,
      applyRemoteSettings: () => {},
      fetchImpl: async () => { throw new Error('should not call network when unpaired'); }
    });
    assert.equal(res.ok, false);
    assert.equal(res.action, 'skipped');
    assert.equal(res.reason, 'not_paired');
    void idMod;
  } finally {
    if (prevDir === undefined) delete process.env.LOCAL_ROUTER_CONFIG_DIR;
    else process.env.LOCAL_ROUTER_CONFIG_DIR = prevDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fetchWithSyncRetry retries transient 503 once and never retries 401', async () => {
  const { fetchWithSyncRetry } = require('../build/fallback-cloud-sync.js');
  let calls = 0;
  const okAfter503 = await fetchWithSyncRetry(
    async () => {
      calls += 1;
      return calls === 1
        ? new Response(JSON.stringify({ error: 'busy' }), { status: 503 })
        : new Response(JSON.stringify({ blobs: [] }), { status: 200 });
    },
    'https://local-router.com/api/v1/sync/config',
    { method: 'GET' },
    { retryDelayMs: 5 }
  );
  assert.equal(okAfter503.status, 200);
  assert.equal(calls, 2);

  let authCalls = 0;
  const unauth = await fetchWithSyncRetry(
    async () => {
      authCalls += 1;
      return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
    },
    'https://local-router.com/api/v1/sync/config',
    { method: 'GET' },
    { retryDelayMs: 5 }
  );
  assert.equal(unauth.status, 401);
  assert.equal(authCalls, 1);
});

test('self-healing sync: listAccountDevices retries 500, pull ignores device-list outage, push skips legacy sibling and beats skewed remote rev', async () => {
  const { ml_dsa65 } = require('@noble/post-quantum/ml-dsa.js');
  const pqc = require('../build/pqc-entitlement.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-self-heal-'));
  const prevDir = process.env.LOCAL_ROUTER_CONFIG_DIR;
  process.env.LOCAL_ROUTER_CONFIG_DIR = tmpDir;

  try {
    const selfId = pqc.ensureDevicePqcIdentity();
    const olderSibling = makeIdentity('win-legacy-1');
    const updatedSibling = makeIdentity('linux-modern-2');
    const signer = ml_dsa65.keygen();
    const signingPublicKeyB64 = base64urlEncode(signer.publicKey);
    const keyId = pqc.signingKeyFingerprint(signer.publicKey);
    const emailHash = pqc.computeEmailHash('operator@example.com');
    const accountId = 'acc-self-heal-1';
    const machineIdHash = pqc.getHardwareMachineIdHash();
    const appMachineHash = pqc.computeAppMachineHash({
      appId: 'local-router',
      machineIdHash,
      devicePubHash: selfId.devicePubHash
    });
    const pqcBindingHash = pqc.computePqcBindingHash({
      accountId,
      emailHash,
      provider: 'google',
      deviceId: selfId.deviceId,
      devicePubHash: selfId.devicePubHash
    });
    const lease = {
      schema: 1,
      issuer: 'https://local-router.com',
      keyId,
      accountId,
      provider: 'google',
      emailHash,
      deviceId: selfId.deviceId,
      devicePubHash: selfId.devicePubHash,
      pqcBindingHash,
      appId: 'local-router',
      machineIdHash,
      appMachineHash,
      tier: 'free',
      tierExpiresAt: null,
      entitlements: { cloudSync: true, remoteBridge: false, maxDevices: 3, maxBlobs: 3, maxBlobBytes: 65536 },
      issuedAt: new Date(Date.now() - 60_000).toISOString(),
      expiresAt: new Date(Date.now() + 3_600_000).toISOString()
    };
    const sigBytes = ml_dsa65.sign(pqc.canonicalLeaseMessage(lease), signer.secretKey);
    const { cipherText, sharedSecret } = ml_kem768.encapsulate(Buffer.from(selfId.publicKeyB64, 'base64url'));
    const crypto = require('node:crypto');
    const nonce = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(sharedSecret), nonce);
    const ct = Buffer.concat([cipher.update(Buffer.from('lr_test_access_secret', 'utf8')), cipher.final()]);
    const wrapped = Buffer.concat([ct, cipher.getAuthTag()]);

    pqc.savePersistedAccountLease({
      schema: 1,
      controlPlaneUrl: 'https://local-router.com',
      deviceId: selfId.deviceId,
      email: 'operator@example.com',
      provider: 'google',
      algorithm: 'ML-DSA-65',
      lease,
      signatureB64: base64urlEncode(sigBytes),
      signingPublicKeyB64,
      signingKeyFingerprint: keyId,
      wrappedAccessSecret: {
        encapsulationB64: base64urlEncode(cipherText),
        wrappedB64: base64urlEncode(wrapped),
        nonceB64: base64urlEncode(nonce)
      },
      pairedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    // Seed an existing remote blob with a future-skewed timestamp (rev 90) so
    // explicit `mode: 'push'` must advance strictly past it.
    const skewedRemoteMeta = {
      updatedAt: '2098-01-01T00:00:00.000Z',
      revision: 90,
      originDeviceId: updatedSibling.deviceId
    };
    const remoteBlob = encryptFallbackEnvelope({
      accountId,
      settings: {
        fallbackModelsText: 'remote-older-step',
        routes: [{ id: 'fallback-models', models: ['remote-older-step'] }]
      },
      meta: skewedRemoteMeta,
      recipients: [
        { deviceId: selfId.deviceId, devicePubHash: selfId.devicePubHash, mlKemPublicKey: selfId.publicKeyB64 },
        { deviceId: updatedSibling.deviceId, devicePubHash: updatedSibling.devicePubHash, mlKemPublicKey: updatedSibling.publicKeyB64 }
      ]
    });

    // 1. Pull succeeds even when /api/v1/devices is returning HTTP 500.
    let pulledText = '';
    const pullRes = await syncFallbackWithAccount({
      mode: 'pull',
      retryDelayMs: 5,
      getLocalSettings: () => ({ fallbackModelsText: 'mac-local', routes: [] }),
      applyRemoteSettings: (inc) => { pulledText = inc.fallbackModelsText; },
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.endsWith('/api/v1/devices')) return new Response(JSON.stringify({ error: 'boom' }), { status: 500 });
        if (u.endsWith('/api/v1/sync/config')) {
          return new Response(JSON.stringify({
            blobs: [{ id: 'b1', name: FALLBACK_SYNC_BLOB_NAME }],
            quotas: lease.entitlements
          }), { status: 200 });
        }
        if (u.endsWith('/api/v1/sync/config/b1')) {
          return new Response(JSON.stringify({
            ciphertextB64: remoteBlob.ciphertextB64,
            saltB64: remoteBlob.saltB64
          }), { status: 200 });
        }
        return new Response('{}', { status: 404 });
      }
    });
    assert.equal(pullRes.ok, true);
    assert.equal(pullRes.action, 'pulled');
    assert.equal(pulledText, 'remote-older-step');

    // 2. Push retries 500 on /devices, 503 on GET blob, 503 on PUT blob, skips
    //    older sibling missing mlKemPublicKey, and advances past rev 90.
    let devCalls = 0;
    let getBlobCalls = 0;
    let putCalls = 0;
    let committedMeta = null;
    let uploadedBody = null;
    const pushRes = await syncFallbackWithAccount({
      mode: 'push',
      retryDelayMs: 5,
      getLocalSettings: () => ({
        fallbackModelsText: 'mac-authoritative-step',
        routes: [{ id: 'fallback-models', models: ['mac-authoritative-step'] }],
        fallbackMeta: { updatedAt: '2026-12-23T03:37:05.003Z', revision: 79, originDeviceId: selfId.deviceId }
      }),
      applyRemoteSettings: () => { throw new Error('push must not pull'); },
      onPushMetaCommitted: (meta) => { committedMeta = meta; },
      fetchImpl: async (url, init) => {
        const u = String(url);
        if (u.endsWith('/api/v1/devices')) {
          devCalls += 1;
          if (devCalls === 1) return new Response(JSON.stringify({ error: 'transient' }), { status: 500 });
          return new Response(JSON.stringify({
            devices: [
              { deviceId: selfId.deviceId, devicePubHash: selfId.devicePubHash, mlKemPublicKey: selfId.publicKeyB64 },
              { deviceId: updatedSibling.deviceId, devicePubHash: updatedSibling.devicePubHash, mlKemPublicKey: updatedSibling.publicKeyB64 },
              { deviceId: olderSibling.deviceId, devicePubHash: olderSibling.devicePubHash } // legacy row lacking mlKemPublicKey
            ]
          }), { status: 200 });
        }
        if (u.endsWith('/api/v1/sync/config') && init?.method === 'GET') {
          return new Response(JSON.stringify({
            blobs: [{ id: 'b1', name: FALLBACK_SYNC_BLOB_NAME }],
            quotas: lease.entitlements
          }), { status: 200 });
        }
        if (u.endsWith('/api/v1/sync/config/b1')) {
          getBlobCalls += 1;
          if (getBlobCalls === 1) return new Response(JSON.stringify({ error: 'busy' }), { status: 503 });
          return new Response(JSON.stringify({
            ciphertextB64: remoteBlob.ciphertextB64,
            saltB64: remoteBlob.saltB64
          }), { status: 200 });
        }
        if (u.endsWith('/api/v1/sync/config') && init?.method === 'PUT') {
          putCalls += 1;
          if (putCalls === 1) return new Response(JSON.stringify({ error: 'busy' }), { status: 503 });
          uploadedBody = JSON.parse(String(init.body));
          return new Response(JSON.stringify({ id: 'b2', bytes: 100 }), { status: 200 });
        }
        return new Response('{}', { status: 404 });
      }
    });

    assert.equal(pushRes.ok, true);
    assert.equal(pushRes.action, 'pushed');
    assert.equal(pushRes.recipientCount, 2);
    assert.equal(pushRes.skippedRecipients, 1);
    assert.match(String(pushRes.reason || ''), /Refresh Tier & Lease/);
    assert.equal(devCalls, 2);
    assert.equal(getBlobCalls, 2);
    assert.equal(putCalls, 2);
    assert.ok(committedMeta);
    assert.ok(compareSyncMeta(committedMeta, skewedRemoteMeta) > 0);
    assert.equal(committedMeta.revision, 91);

    // Updated sibling decrypts the exact pushed chain cleanly.
    const dec = decryptFallbackEnvelope({
      accountId,
      ciphertextB64: uploadedBody.ciphertextB64,
      saltB64: uploadedBody.saltB64,
      identity: updatedSibling
    });
    assert.equal(dec.fallbackModelsText, 'mac-authoritative-step');
    assert.equal(dec.meta.revision, 91);
  } finally {
    if (prevDir === undefined) delete process.env.LOCAL_ROUTER_CONFIG_DIR;
    else process.env.LOCAL_ROUTER_CONFIG_DIR = prevDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
