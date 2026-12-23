/**
 * PQC Identity Binding & Tier-Gated Lease Enforcement tests for local-router.
 * Verifies byte-identical SHA3-256 PQC binding hash, ML-DSA-65 lease
 * verification, ML-KEM-768 wrapped renew credential round-trip, control-plane
 * pairing/renewal, and tier-gated remote bridge enforcement in inbound-auth.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCipheriv, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ml_kem768 } = require('@noble/post-quantum/ml-kem.js');
const { ml_dsa65 } = require('@noble/post-quantum/ml-dsa.js');

const pqcEnt = require('../build/pqc-entitlement.js');
const inboundAuth = require('../build/inbound-auth.js');

function withTempConfigDir(fn) {
  const prevDir = process.env.LOCAL_ROUTER_CONFIG_DIR;
  const prevReq = process.env.LOCAL_ROUTER_REQUIRE_LEASE;
  const prevKey = process.env.LOCAL_ROUTER_ACCESS_KEY;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-pqc-ent-'));
  process.env.LOCAL_ROUTER_CONFIG_DIR = tmp;
  delete process.env.LOCAL_ROUTER_REQUIRE_LEASE;
  delete process.env.LOCAL_ROUTER_ACCESS_KEY;
  const cleanup = () => {
    if (prevDir === undefined) delete process.env.LOCAL_ROUTER_CONFIG_DIR;
    else process.env.LOCAL_ROUTER_CONFIG_DIR = prevDir;
    if (prevReq === undefined) delete process.env.LOCAL_ROUTER_REQUIRE_LEASE;
    else process.env.LOCAL_ROUTER_REQUIRE_LEASE = prevReq;
    if (prevKey === undefined) delete process.env.LOCAL_ROUTER_ACCESS_KEY;
    else process.env.LOCAL_ROUTER_ACCESS_KEY = prevKey;
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  return Promise.resolve().then(() => fn(tmp)).finally(cleanup);
}

function wrapSecretForTest(clientPkB64, plaintextSecret) {
  const pk = pqcEnt.base64urlDecode(clientPkB64);
  const { sharedSecret, cipherText } = ml_kem768.encapsulate(pk);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(sharedSecret), nonce);
  const enc = Buffer.concat([cipher.update(Buffer.from(plaintextSecret, 'utf8')), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    encapsulationB64: pqcEnt.base64urlEncode(cipherText),
    wrappedB64: pqcEnt.base64urlEncode(Buffer.concat([enc, tag])),
    nonceB64: pqcEnt.base64urlEncode(nonce)
  };
}

function signTestLease(signingKeys, overrides = {}) {
  const identity = pqcEnt.ensureDevicePqcIdentity();
  const email = overrides.email || 'alice.smith+dev@googlemail.com';
  const provider = overrides.provider || 'google';
  const accountId = overrides.accountId || '11111111-2222-4333-8444-555555555555';
  const emailHash = pqcEnt.computeEmailHash(email);
  const devicePubHash = overrides.devicePubHash || identity.devicePubHash;
  const deviceId = overrides.deviceId || identity.deviceId;
  const pqcBindingHash = pqcEnt.computePqcBindingHash({
    accountId,
    emailHash,
    provider,
    deviceId,
    devicePubHash
  });
  const keyId = pqcEnt.signingKeyFingerprint(signingKeys.publicKey);
  const lease = {
    schema: 1,
    issuer: 'https://local-router.com',
    keyId,
    accountId,
    provider,
    emailHash,
    deviceId,
    devicePubHash,
    pqcBindingHash,
    ...(overrides.accountInferenceKeyHash ? { accountInferenceKeyHash: overrides.accountInferenceKeyHash } : {}),
    tier: overrides.tier || 'pro',
    tierExpiresAt: overrides.tierExpiresAt ?? '2027-01-01T00:00:00.000Z',
    entitlements: {
      cloudSync: true,
      remoteBridge: overrides.remoteBridge ?? true,
      maxDevices: overrides.maxDevices ?? 10,
      maxBlobs: 50,
      maxBlobBytes: 262144
    },
    issuedAt: new Date().toISOString(),
    expiresAt: overrides.expiresAt || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
  };
  const sig = ml_dsa65.sign(pqcEnt.canonicalLeaseMessage(lease), signingKeys.secretKey);
  return {
    email,
    provider,
    lease,
    signatureB64: pqcEnt.base64urlEncode(sig),
    signingPublicKeyB64: pqcEnt.base64urlEncode(signingKeys.publicKey),
    signingKeyFingerprint: keyId
  };
}

test('computeEmailHash & computePqcBindingHash normalize Gmail aliases identically and verify ML-DSA-65', async () => {
  await withTempConfigDir(async () => {
    assert.equal(
      pqcEnt.computeEmailHash('Alice.Smith+tag@googlemail.com'),
      pqcEnt.computeEmailHash('alicesmith@gmail.com')
    );
    const signingKeys = ml_dsa65.keygen();
    const signed = signTestLease(signingKeys);
    const identity = pqcEnt.ensureDevicePqcIdentity();

    const ok = pqcEnt.verifyAppLease({
      lease: signed.lease,
      signatureB64: signed.signatureB64,
      signingPublicKeyB64: signed.signingPublicKeyB64,
      expectedDevicePubHash: identity.devicePubHash,
      expectedEmail: 'alicesmith@gmail.com'
    });
    assert.equal(ok.valid, true);

    const forged = pqcEnt.verifyAppLease({
      lease: { ...signed.lease, tier: 'business' },
      signatureB64: signed.signatureB64,
      signingPublicKeyB64: signed.signingPublicKeyB64,
      expectedDevicePubHash: identity.devicePubHash
    });
    assert.equal(forged.valid, false);
    assert.equal(forged.reason, 'invalid_signature');

    const otherMachine = pqcEnt.verifyAppLease({
      lease: signed.lease,
      signatureB64: signed.signatureB64,
      signingPublicKeyB64: signed.signingPublicKeyB64,
      expectedDevicePubHash: pqcEnt.computeDevicePubHash(pqcEnt.base64urlEncode(ml_kem768.keygen().publicKey))
    });
    assert.equal(otherMachine.valid, false);
    assert.equal(otherMachine.reason, 'device_key_mismatch');
  });
});

test('pairWithControlPlane + refreshLeaseFromControlPlane verify ML-DSA-65 and unwrap ML-KEM-768 renew token in memory', async () => {
  await withTempConfigDir(async () => {
    const signingKeys = ml_dsa65.keygen();
    const renewSecret = 'lrc-renew-secret-never-plaintext-on-disk';
    let seenAuthHeader = '';

    const mockFetch = async (url, init) => {
      const reqBody = JSON.parse(String(init.body || '{}'));
      if (String(url).endsWith('/api/v1/devices/pair')) {
        assert.equal(reqBody.pairingCode, 'lrp_test_pairing_code_12345');
        const signed = signTestLease(signingKeys, { tier: 'free', maxDevices: 3, tierExpiresAt: null });
        return new Response(JSON.stringify({
          paired: true,
          deviceId: reqBody.deviceId,
          provider: 'google',
          email: signed.email,
          pqcBindingHash: signed.lease.pqcBindingHash,
          algorithm: 'ML-DSA-65',
          lease: signed.lease,
          signatureB64: signed.signatureB64,
          signingPublicKeyB64: signed.signingPublicKeyB64,
          signingKeyFingerprint: signed.signingKeyFingerprint,
          delivery: 'ml-kem-768-wrapped',
          wrappedAccessSecret: wrapSecretForTest(reqBody.mlKemPublicKey, renewSecret)
        }), { status: 201, headers: { 'content-type': 'application/json' } });
      }
      if (String(url).endsWith('/api/v1/devices/lease')) {
        seenAuthHeader = String(init.headers?.authorization || '');
        const signed = signTestLease(signingKeys, { tier: 'pro', maxDevices: 10 });
        return new Response(JSON.stringify({
          renewed: true,
          deviceId: reqBody.deviceId,
          provider: 'google',
          pqcBindingHash: signed.lease.pqcBindingHash,
          algorithm: 'ML-DSA-65',
          lease: signed.lease,
          signatureB64: signed.signatureB64,
          signingPublicKeyB64: signed.signingPublicKeyB64,
          signingKeyFingerprint: signed.signingKeyFingerprint
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: 'unexpected url' }), { status: 404 });
    };

    const paired = await pqcEnt.pairWithControlPlane({
      pairingCode: 'lrp_test_pairing_code_12345',
      controlPlaneUrl: 'https://local-router.com',
      fetchImpl: mockFetch
    });
    assert.equal(paired.paired, true);
    assert.equal(paired.valid, true);
    assert.equal(paired.tier, 'free');
    assert.match(paired.pqcBindingHash, /^pqc3:[0-9a-f]{64}$/);

    // Verify plaintext renew secret is NEVER written to account-lease.json
    const rawDisk = fs.readFileSync(pqcEnt.accountLeasePath(), 'utf8');
    assert.equal(rawDisk.includes(renewSecret), false, 'renew secret must stay ML-KEM-768-wrapped on disk');

    // Refresh unwraps renew secret in memory and upgrades local lease to Pro
    const refreshed = await pqcEnt.refreshLeaseFromControlPlane({ fetchImpl: mockFetch });
    assert.equal(seenAuthHeader, `Bearer ${renewSecret}`);
    assert.equal(refreshed.valid, true);
    assert.equal(refreshed.tier, 'pro');
    assert.equal(refreshed.entitlements.maxDevices, 10);

    // List, rename, and delete tied devices via in-memory ML-KEM-768 unwrapped credential
    const deviceMockFetch = async (url, init) => {
      assert.equal(init.headers.authorization, `Bearer ${renewSecret}`);
      if (String(url).endsWith('/api/v1/devices') && init.method === 'GET') {
        return new Response(JSON.stringify({
          devices: [{ deviceId: paired.deviceId, platform: 'macos', clientKind: 'cli', label: 'Mac Studio' }],
          usage: { deviceCount: 1, maxDevices: 10 },
          quotas: { tier: 'pro', maxBlobs: 50, maxBlobBytes: 262144, maxDevices: 10 }
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (init.method === 'PATCH') {
        const b = JSON.parse(String(init.body || '{}'));
        return new Response(JSON.stringify({ updated: true, deviceId: paired.deviceId, label: b.label }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      if (init.method === 'DELETE') {
        return new Response(JSON.stringify({ revoked: true, deviceId: paired.deviceId }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      throw new Error(`unexpected ${init.method} ${url}`);
    };
    const listed = await pqcEnt.listAccountDevices({ fetchImpl: deviceMockFetch });
    assert.equal(listed.devices.length, 1);
    assert.equal(listed.usage.maxDevices, 10);
    const renamed = await pqcEnt.renameAccountDevice(paired.deviceId, 'Renamed Mac', { fetchImpl: deviceMockFetch });
    assert.equal(renamed.label, 'Renamed Mac');
    const deleted = await pqcEnt.revokeAccountDevice(paired.deviceId, { fetchImpl: deviceMockFetch });
    assert.equal(deleted.revoked, true);
    assert.equal(deleted.unpairedLocal, true);
    assert.equal(pqcEnt.evaluateAccountLeaseStatus().paired, false);
  });
});

test('tier-gated inbound-auth enforcement: loopback always open; remote bridge fails closed on expired/tampered lease or LOCAL_ROUTER_REQUIRE_LEASE=1', async () => {
  await withTempConfigDir(async () => {
    process.env.LOCAL_ROUTER_ACCESS_KEY = 'bridge-test-key-xyz';
    const signingKeys = ml_dsa65.keygen();

    const loopbackReq = {
      path: '/v1/chat/completions',
      headers: {},
      socket: { remoteAddress: '127.0.0.1' }
    };
    const publicReq = {
      path: '/v1/chat/completions',
      headers: {
        'cf-connecting-ip': '203.0.113.55',
        authorization: 'Bearer bridge-test-key-xyz'
      },
      socket: { remoteAddress: '127.0.0.1' }
    };

    // 1. Unpaired + LOCAL_ROUTER_REQUIRE_LEASE unset -> loopback & keyed bridge both allowed (OSS compatibility)
    assert.deepEqual(inboundAuth.evaluateInboundAccess(loopbackReq), { allow: true });
    assert.deepEqual(inboundAuth.evaluateInboundAccess(publicReq), { allow: true });

    // 2. Unpaired + LOCAL_ROUTER_REQUIRE_LEASE=1 -> loopback still allowed, remote bridge fails closed 403
    process.env.LOCAL_ROUTER_REQUIRE_LEASE = '1';
    assert.deepEqual(inboundAuth.evaluateInboundAccess(loopbackReq), { allow: true });
    const reqLeaseBlocked = inboundAuth.evaluateInboundAccess(publicReq);
    assert.equal(reqLeaseBlocked.allow, false);
    assert.equal(reqLeaseBlocked.status, 403);
    assert.match(reqLeaseBlocked.body, /not_paired/);

    // 3. Valid ML-DSA-65 lease saved -> remote bridge allowed even under LOCAL_ROUTER_REQUIRE_LEASE=1
    const validSigned = signTestLease(signingKeys, { tier: 'pro' });
    const identity = pqcEnt.ensureDevicePqcIdentity();
    pqcEnt.savePersistedAccountLease({
      schema: 1,
      controlPlaneUrl: 'https://local-router.com',
      deviceId: identity.deviceId,
      email: validSigned.email,
      provider: 'google',
      algorithm: 'ML-DSA-65',
      lease: validSigned.lease,
      signatureB64: validSigned.signatureB64,
      signingPublicKeyB64: validSigned.signingPublicKeyB64,
      signingKeyFingerprint: validSigned.signingKeyFingerprint,
      pairedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    assert.deepEqual(inboundAuth.evaluateInboundAccess(publicReq), { allow: true });

    // 4. Expired lease on disk -> fails closed 403 even when LOCAL_ROUTER_REQUIRE_LEASE is unset
    delete process.env.LOCAL_ROUTER_REQUIRE_LEASE;
    const expiredSigned = signTestLease(signingKeys, {
      tier: 'pro',
      expiresAt: new Date(Date.now() - 60_000).toISOString()
    });
    pqcEnt.savePersistedAccountLease({
      schema: 1,
      controlPlaneUrl: 'https://local-router.com',
      deviceId: identity.deviceId,
      email: expiredSigned.email,
      provider: 'google',
      algorithm: 'ML-DSA-65',
      lease: expiredSigned.lease,
      signatureB64: expiredSigned.signatureB64,
      signingPublicKeyB64: expiredSigned.signingPublicKeyB64,
      signingKeyFingerprint: expiredSigned.signingKeyFingerprint,
      pairedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    assert.deepEqual(inboundAuth.evaluateInboundAccess(loopbackReq), { allow: true });
    const expiredBlocked = inboundAuth.evaluateInboundAccess(publicReq);
    assert.equal(expiredBlocked.allow, false);
    assert.equal(expiredBlocked.status, 403);
    assert.match(expiredBlocked.body, /lease_expired/);
  });
});

test('internal per-machine PQC bridge key: deterministic in memory, zero plaintext on disk, rotatable, and respects env > pqc-vault > machine-pqc precedence', async () => {
  await withTempConfigDir(async () => {
    try {
      const k1 = pqcEnt.deriveMachineBridgeAccessKey();
      const k1Again = pqcEnt.deriveMachineBridgeAccessKey();
      assert.match(k1.accessKey, /^lrk_[0-9a-f]{64}$/);
      assert.equal(k1.accessKey, k1Again.accessKey, 'stable derivation for same machine + epoch');
      assert.equal(k1.epoch, 1);
      assert.match(k1.fingerprint, /^sha3:[0-9a-f]{16}$/);

      // Plaintext bridge key must NEVER appear in device-pqc-identity.json
      const identityRaw = fs.readFileSync(pqcEnt.deviceIdentityPath(), 'utf8');
      assert.equal(identityRaw.includes(k1.accessKey), false, 'bridge key must be derived in memory, never stored in plaintext');

      // Machine key authorizes public inference when noted
      inboundAuth.noteMachineAccessKey(k1.accessKey);
      assert.equal(inboundAuth.getConfiguredAccessKeySource(), 'machine-pqc');
      const okReq = {
        path: '/v1/models',
        headers: { 'cf-connecting-ip': '203.0.113.10', authorization: `Bearer ${k1.accessKey}` },
        socket: { remoteAddress: '127.0.0.1' }
      };
      assert.deepEqual(inboundAuth.evaluateInboundAccess(okReq), { allow: true });

      // Rotating epoch generates a brand-new key and immediately invalidates the previous one
      const k2 = pqcEnt.rotateMachineBridgeAccessKey();
      assert.equal(k2.epoch, 2);
      assert.notEqual(k2.accessKey, k1.accessKey);
      inboundAuth.noteMachineAccessKey(k2.accessKey);
      assert.equal(inboundAuth.evaluateInboundAccess(okReq).status, 401, 'old epoch key rejected after rotation');
      assert.deepEqual(
        inboundAuth.evaluateInboundAccess({
          path: '/v1/models',
          headers: { 'cf-connecting-ip': '203.0.113.10', authorization: `Bearer ${k2.accessKey}` },
          socket: { remoteAddress: '127.0.0.1' }
        }),
        { allow: true }
      );

      // Vault key overrides machine key; env key overrides both
      inboundAuth.noteVaultAccessKey('vault-key-override-123');
      assert.equal(inboundAuth.getConfiguredAccessKeySource(), 'pqc-vault');
      assert.equal(inboundAuth.getConfiguredAccessKey(), 'vault-key-override-123');
      process.env.LOCAL_ROUTER_ACCESS_KEY = 'env-key-override-456';
      assert.equal(inboundAuth.getConfiguredAccessKeySource(), 'env');
      assert.equal(inboundAuth.getConfiguredAccessKey(), 'env-key-override-456');
    } finally {
      inboundAuth.noteMachineAccessKey('');
      inboundAuth.noteVaultAccessKey('');
      delete process.env.LOCAL_ROUTER_ACCESS_KEY;
    }
  });
});

test('accountInferenceKeyHash in signed ML-DSA-65 lease authorizes forwarded lrk_ key end-to-end and fails closed otherwise', async () => {
  await withTempConfigDir(async () => {
    const signingKeys = ml_dsa65.keygen();
    const identity = pqcEnt.ensureDevicePqcIdentity();
    const accountKey = `lrk_${'a1b2c3d4'.repeat(8)}`;
    const accountKeyHash = pqcEnt.bridgeKeyHash(accountKey);
    const wrongKey = `lrk_${'deadbeef'.repeat(8)}`;

    const saveSigned = (signed) => {
      pqcEnt.savePersistedAccountLease({
        schema: 1,
        controlPlaneUrl: 'https://local-router.com',
        deviceId: identity.deviceId,
        email: signed.email,
        provider: 'google',
        algorithm: 'ML-DSA-65',
        lease: signed.lease,
        signatureB64: signed.signatureB64,
        signingPublicKeyB64: signed.signingPublicKeyB64,
        signingKeyFingerprint: signed.signingKeyFingerprint,
        pairedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
    };

    const reqWithKey = (key, reqPath = '/v1/chat/completions', headerStyle = 'bearer') => ({
      path: reqPath,
      headers: {
        'cf-connecting-ip': '203.0.113.42',
        ...(headerStyle === 'bearer' ? { authorization: `Bearer ${key}` } : { 'x-api-key': key })
      },
      socket: { remoteAddress: '127.0.0.1' }
    });

    try {
      // 1. Valid Pro lease with accountInferenceKeyHash authorizes with NO LOCAL_ROUTER_ACCESS_KEY
      const proSigned = signTestLease(signingKeys, {
        tier: 'pro',
        remoteBridge: true,
        accountInferenceKeyHash: accountKeyHash
      });
      saveSigned(proSigned);
      assert.equal(pqcEnt.evaluateAccountLeaseStatus().accountInferenceKeyHash, accountKeyHash);
      assert.deepEqual(inboundAuth.evaluateInboundAccess(reqWithKey(accountKey, '/v1/chat/completions', 'bearer')), { allow: true });
      assert.deepEqual(inboundAuth.evaluateInboundAccess(reqWithKey(accountKey, '/v1/models', 'x-api-key')), { allow: true });

      // Wrong key -> 401; admin path with valid key -> 403
      assert.equal(inboundAuth.evaluateInboundAccess(reqWithKey(wrongKey)).status, 401);
      assert.equal(inboundAuth.evaluateInboundAccess(reqWithKey(accountKey, '/config')).status, 403);

      // 2. Also authorizes alongside a different machine-derived PQC bridge key
      const machineKey = pqcEnt.deriveMachineBridgeAccessKey(identity);
      inboundAuth.noteMachineAccessKey(machineKey.accessKey);
      assert.deepEqual(inboundAuth.evaluateInboundAccess(reqWithKey(accountKey)), { allow: true });
      assert.deepEqual(inboundAuth.evaluateInboundAccess(reqWithKey(machineKey.accessKey)), { allow: true });
      inboundAuth.noteMachineAccessKey('');

      // 3. Valid Free-tier lease with accountInferenceKeyHash -> fails closed 403
      const freeSigned = signTestLease(signingKeys, {
        tier: 'free',
        remoteBridge: false,
        accountInferenceKeyHash: accountKeyHash
      });
      saveSigned(freeSigned);
      const freeVerdict = inboundAuth.evaluateInboundAccess(reqWithKey(accountKey));
      assert.equal(freeVerdict.allow, false);
      assert.equal(freeVerdict.status, 403);

      // 4. Expired lease -> never exposes accountInferenceKeyHash and fails closed 503 (no local key)
      const expiredSigned = signTestLease(signingKeys, {
        tier: 'pro',
        remoteBridge: true,
        accountInferenceKeyHash: accountKeyHash,
        expiresAt: new Date(Date.now() - 60_000).toISOString()
      });
      saveSigned(expiredSigned);
      assert.equal(pqcEnt.evaluateAccountLeaseStatus().accountInferenceKeyHash, null);
      assert.equal(inboundAuth.evaluateInboundAccess(reqWithKey(accountKey)).status, 503);

      // 5. Tampered lease -> never exposes accountInferenceKeyHash and fails closed 503
      saveSigned(proSigned);
      const tampered = pqcEnt.loadPersistedAccountLease();
      tampered.lease.accountInferenceKeyHash = pqcEnt.bridgeKeyHash(wrongKey);
      pqcEnt.savePersistedAccountLease(tampered);
      assert.equal(pqcEnt.evaluateAccountLeaseStatus().accountInferenceKeyHash, null);
      assert.equal(inboundAuth.evaluateInboundAccess(reqWithKey(wrongKey)).status, 503);
    } finally {
      inboundAuth.noteMachineAccessKey('');
      inboundAuth.noteVaultAccessKey('');
      delete process.env.LOCAL_ROUTER_ACCESS_KEY;
    }
  });
});

test('orchestrated account lrk_ key generate/revoke auto-refreshes ML-DSA-65 lease and switches primary without storing plaintext key', async () => {
  await withTempConfigDir(async () => {
    const signingKeys = ml_dsa65.keygen();
    const renewSecret = 'renew-secret-orch-0123456789abcdef';
    const keyV1 = `lrk_${'1'.repeat(64)}`;
    const hashV1 = pqcEnt.bridgeKeyHash(keyV1);
    let currentKeyHash = null;
    const calls = [];

    const mockFetch = async (url, init) => {
      const u = String(url);
      const method = String(init?.method || 'GET').toUpperCase();
      calls.push(`${method} ${new URL(u).pathname}`);
      const reqBody = init?.body ? JSON.parse(String(init.body)) : {};

      if (u.endsWith('/api/v1/devices/pair')) {
        const signed = signTestLease(signingKeys, { tier: 'pro', remoteBridge: true, maxDevices: 10 });
        return new Response(JSON.stringify({
          paired: true,
          deviceId: reqBody.deviceId,
          provider: 'google',
          email: signed.email,
          pqcBindingHash: signed.lease.pqcBindingHash,
          algorithm: 'ML-DSA-65',
          lease: signed.lease,
          signatureB64: signed.signatureB64,
          signingPublicKeyB64: signed.signingPublicKeyB64,
          signingKeyFingerprint: signed.signingKeyFingerprint,
          delivery: 'ml-kem-768-wrapped',
          wrappedAccessSecret: wrapSecretForTest(reqBody.mlKemPublicKey, renewSecret)
        }), { status: 201, headers: { 'content-type': 'application/json' } });
      }
      assert.equal(init?.headers?.authorization, `Bearer ${renewSecret}`);
      if (u.endsWith('/api/v1/inference-key') && method === 'POST') {
        currentKeyHash = hashV1;
        return new Response(JSON.stringify({
          inferenceKey: keyV1,
          prefix: 'lrk_111111…1111',
          createdAt: new Date().toISOString(),
          primaryDeviceId: 'dev-a',
          inferenceEndpoint: 'https://inference.local-router.com/v1',
          recommendedModel: 'fallback-models',
          tier: 'pro',
          remoteBridgeEntitled: true
        }), { status: 201, headers: { 'content-type': 'application/json' } });
      }
      if (u.endsWith('/api/v1/inference-key') && method === 'DELETE') {
        currentKeyHash = null;
        return new Response(JSON.stringify({ revoked: true }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (u.endsWith('/api/v1/inference-key') && method === 'GET') {
        return new Response(JSON.stringify({
          configured: Boolean(currentKeyHash),
          prefix: currentKeyHash ? 'lrk_111111…1111' : null,
          inferenceEndpoint: 'https://inference.local-router.com/v1',
          recommendedModel: 'fallback-models',
          tier: 'pro',
          remoteBridgeEntitled: true
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (u.endsWith('/api/v1/devices/lease') && method === 'POST') {
        const signed = signTestLease(signingKeys, {
          tier: 'pro',
          remoteBridge: true,
          maxDevices: 10,
          ...(currentKeyHash ? { accountInferenceKeyHash: currentKeyHash } : {})
        });
        return new Response(JSON.stringify({
          renewed: true,
          deviceId: reqBody.deviceId,
          provider: 'google',
          pqcBindingHash: signed.lease.pqcBindingHash,
          algorithm: 'ML-DSA-65',
          lease: signed.lease,
          signatureB64: signed.signatureB64,
          signingPublicKeyB64: signed.signingPublicKeyB64,
          signingKeyFingerprint: signed.signingKeyFingerprint
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (u.endsWith('/api/v1/devices/primary') && method === 'PUT') {
        return new Response(JSON.stringify({
          updated: true,
          primaryDeviceId: reqBody.deviceId,
          label: 'Primary Rig',
          tunnelHostname: 't-primary-0123456789.local-router.com'
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 404 });
    };

    await pqcEnt.pairWithControlPlane({
      pairingCode: 'lrp_orch_test_1234567890',
      controlPlaneUrl: 'https://local-router.com',
      fetchImpl: mockFetch
    });

    const created = await pqcEnt.generateAccountInferenceKey({ fetchImpl: mockFetch });
    assert.equal(created.inferenceKey, keyV1);
    assert.equal(created.leaseRefreshed, true);
    assert.equal(pqcEnt.evaluateAccountLeaseStatus().accountInferenceKeyHash, hashV1);
    const diskLease = fs.readFileSync(pqcEnt.accountLeasePath(), 'utf8');
    assert.equal(diskLease.includes(keyV1), false, 'plaintext lrk_ key must never be stored in account-lease.json');

    const status = await pqcEnt.getAccountInferenceKeyStatus({ fetchImpl: mockFetch });
    assert.equal(status.configured, true);

    const switched = await pqcEnt.setPrimaryAccountDevice('wsl-box-2', { fetchImpl: mockFetch });
    assert.equal(switched.primaryDeviceId, 'wsl-box-2');
    await assert.rejects(() => pqcEnt.setPrimaryAccountDevice('../bad'), /invalid deviceId/);

    const revoked = await pqcEnt.revokeAccountInferenceKey({ fetchImpl: mockFetch });
    assert.equal(revoked.revoked, true);
    assert.equal(revoked.leaseRefreshed, true);
    assert.equal(pqcEnt.evaluateAccountLeaseStatus().accountInferenceKeyHash, null);

    assert.deepEqual(calls, [
      'POST /api/v1/devices/pair',
      'POST /api/v1/inference-key',
      'POST /api/v1/devices/lease',
      'GET /api/v1/inference-key',
      'PUT /api/v1/devices/primary',
      'DELETE /api/v1/inference-key',
      'POST /api/v1/devices/lease'
    ]);
  });
});

test('controlPlaneFetch retries transient fetch failed errors and surfaces underlying cause/TLS hints', async () => {
  let attempts = 0;
  const okRes = await pqcEnt.controlPlaneFetch(
    'https://local-router.com/api/v1/devices/lease',
    { method: 'POST', headers: { authorization: 'Bearer secret-must-not-leak' }, body: '{}' },
    {
      retryDelayMs: 5,
      fetchImpl: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect timeout'), { code: 'UND_ERR_CONNECT_TIMEOUT' }) });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
    }
  );
  assert.equal(okRes.status, 200);
  assert.equal(attempts, 2);

  await assert.rejects(
    () => pqcEnt.controlPlaneFetch(
      'https://local-router.com/api/v1/devices/lease',
      { method: 'POST', headers: { authorization: 'Bearer secret-must-not-leak' }, body: '{}' },
      {
        retryDelayMs: 5,
        fetchImpl: async () => {
          throw new TypeError('fetch failed', {
            cause: Object.assign(new Error('unable to verify the first certificate'), { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' })
          });
        }
      }
    ),
    (err) => {
      assert.match(err.message, /https:\/\/local-router\.com\/api\/v1\/devices\/lease/);
      assert.match(err.message, /UNABLE_TO_VERIFY_LEAF_SIGNATURE/);
      assert.match(err.message, /NODE_USE_SYSTEM_CA=1/);
      assert.equal(err.message.includes('secret-must-not-leak'), false);
      assert.equal(err.code, 'UNABLE_TO_VERIFY_LEAF_SIGNATURE');
      return true;
    }
  );

  // Real-socket IPv4 fallback works cleanly against a loopback HTTP test server
  // when a synthetic fetch failure occurs without mocking away global fetch.
  const http = require('node:http');
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ipv4: true }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const prevFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }) });
    };
    const res = await pqcEnt.controlPlaneFetch(`http://127.0.0.1:${addr.port}/api/v1/devices/lease`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}'
    }, { retryDelayMs: 5 });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ipv4: true });
  } finally {
    globalThis.fetch = prevFetch;
    await new Promise((resolve) => server.close(resolve));
  }
});
