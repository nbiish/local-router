import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createRequire } from 'node:module';

import { scrubbedEnv } from './test-env.mjs';

const require = createRequire(import.meta.url);
const { ml_dsa65 } = require('@noble/post-quantum/ml-dsa.js');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-team-subkeys-'));
const configDir = path.join(tmpRoot, 'cfg');
const trajDir = path.join(configDir, 'trajectories');
process.env.LOCAL_ROUTER_CONFIG_DIR = configDir;
process.env.LOCAL_ROUTER_TRAJECTORY_DIR = trajDir;
process.env.LOCAL_ROUTER_MACHINE_ID_OVERRIDE = 'team-subkey-test-machine-0001';

const {
  base64urlEncode,
  bridgeKeyHash,
  canonicalLeaseMessage,
  computeAppMachineHash,
  computeEmailHash,
  computePqcBindingHash,
  ensureDevicePqcIdentity,
  evaluateAccountLeaseStatus,
  getHardwareMachineIdHash,
  savePersistedAccountLease,
  signingKeyFingerprint
} = await import('../build/pqc-entitlement.js');

const { evaluateInboundAccess } = await import('../build/inbound-auth.js');
const {
  TrajectoryTracker,
  analyzeTeamTrajectories,
  clearTrajectories,
  listTrajectorySummaries
} = await import('../build/trajectories.js');

test.after(() => {
  delete process.env.LOCAL_ROUTER_MACHINE_ID_OVERRIDE;
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function buildSignedLease({
  email = 'owner@acme.example',
  tier = 'business',
  remoteBridge = true,
  scopedInferenceKeys = [],
  accountInferenceKeyHash = undefined,
  signer = ml_dsa65.keygen()
}) {
  const identity = ensureDevicePqcIdentity();
  const machineIdHash = getHardwareMachineIdHash();
  const appMachineHash = computeAppMachineHash({
    appId: 'local-router',
    machineIdHash,
    devicePubHash: identity.devicePubHash
  });
  const accountId = 'acct-team-test-01';
  const emailHash = computeEmailHash(email);
  const pqcBindingHash = computePqcBindingHash({
    accountId,
    emailHash,
    provider: 'google',
    deviceId: identity.deviceId,
    devicePubHash: identity.devicePubHash
  });
  const keyId = signingKeyFingerprint(signer.publicKey);
  const lease = {
    schema: 1,
    issuer: 'https://local-router.com',
    keyId,
    accountId,
    provider: 'google',
    emailHash,
    deviceId: identity.deviceId,
    devicePubHash: identity.devicePubHash,
    pqcBindingHash,
    appId: 'local-router',
    machineIdHash,
    appMachineHash,
    ...(accountInferenceKeyHash ? { accountInferenceKeyHash } : {}),
    ...(scopedInferenceKeys.length > 0 ? { scopedInferenceKeys } : {}),
    tier,
    tierExpiresAt: null,
    entitlements: {
      cloudSync: true,
      remoteBridge,
      maxDevices: tier === 'business' ? 50 : 10,
      maxBlobs: 250,
      maxBlobBytes: 1048576,
      maxTeams: tier === 'business' ? 25 : 3,
      maxSubKeysPerTeam: tier === 'business' ? 100 : 15
    },
    issuedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3600_000).toISOString()
  };
  const signature = ml_dsa65.sign(canonicalLeaseMessage(lease), signer.secretKey);
  return {
    schema: 1,
    controlPlaneUrl: 'https://local-router.com',
    deviceId: identity.deviceId,
    email,
    provider: 'google',
    algorithm: 'ML-DSA-65',
    lease,
    signatureB64: base64urlEncode(signature),
    signingPublicKeyB64: base64urlEncode(signer.publicKey),
    signingKeyFingerprint: keyId,
    inferenceEndpoint: 'https://inference.local-router.com/v1',
    tunnelHostname: 't-team-test.local-router.com',
    pairedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

function makeReq({ path: reqPath = '/v1/chat/completions', headers = {}, remoteAddress = '127.0.0.1' }) {
  return {
    method: 'POST',
    path: reqPath,
    url: reqPath,
    headers,
    socket: { remoteAddress }
  };
}

test('evaluateInboundAccess cryptographically verifies ML-DSA-65 lease team & sub-keys, ignores spoofed headers, enforces expiry & tier, and attributes loopback calls', () => {
  const teamParentKey = `lrk_tm_${crypto.randomBytes(32).toString('hex')}`;
  const aliceKey = `lrk_sk_${crypto.randomBytes(32).toString('hex')}`;
  const expiredKey = `lrk_sk_${crypto.randomBytes(32).toString('hex')}`;
  const unknownKey = `lrk_sk_${crypto.randomBytes(32).toString('hex')}`;

  const parentPrefix = `lrk_tm_${teamParentKey.slice(7, 13)}...${teamParentKey.slice(-4)}`;
  const alicePrefix = `lrk_sk_${aliceKey.slice(7, 13)}...${aliceKey.slice(-4)}`;
  const expiredPrefix = `lrk_sk_${expiredKey.slice(7, 13)}...${expiredKey.slice(-4)}`;

  const persisted = buildSignedLease({
    tier: 'business',
    remoteBridge: true,
    scopedInferenceKeys: [
      {
        scope: 'team',
        keyHash: bridgeKeyHash(teamParentKey),
        keyPrefix: parentPrefix,
        teamId: 'team_acme01',
        teamName: 'Acme Engineering',
        teamSlug: 'acme-engineering',
        parentKeyPrefix: parentPrefix
      },
      {
        scope: 'subkey',
        keyHash: bridgeKeyHash(aliceKey),
        keyPrefix: alicePrefix,
        teamId: 'team_acme01',
        teamName: 'Acme Engineering',
        teamSlug: 'acme-engineering',
        parentKeyPrefix: parentPrefix,
        keyId: 'sub_alice01',
        label: 'Alice Chen',
        roleTag: 'employee'
      },
      {
        scope: 'subkey',
        keyHash: bridgeKeyHash(expiredKey),
        keyPrefix: expiredPrefix,
        teamId: 'team_acme01',
        teamName: 'Acme Engineering',
        teamSlug: 'acme-engineering',
        parentKeyPrefix: parentPrefix,
        keyId: 'sub_exp01',
        label: 'Contractor Temp',
        roleTag: 'employee',
        expiresAt: '2020-01-01T00:00:00.000Z'
      }
    ]
  });
  savePersistedAccountLease(persisted);

  const status = evaluateAccountLeaseStatus();
  assert.equal(status.valid, true);
  assert.equal(status.scopedInferenceKeys.length, 3);

  // 1. Public request with Alice's sub-key succeeds and derives identity STRICTLY from ML-DSA-65 lease (ignores spoofed headers!)
  const aliceVerdict = evaluateInboundAccess(makeReq({
    headers: {
      'cf-connecting-ip': '198.51.100.12',
      authorization: `Bearer ${aliceKey}`,
      'x-lr-team-id': 'spoofed-team',
      'x-lr-subkey-label': 'SPOOFED_ADMIN'
    }
  }));
  assert.equal(aliceVerdict.allow, true);
  assert.equal(aliceVerdict.attribution.scope, 'subkey');
  assert.equal(aliceVerdict.attribution.teamId, 'team_acme01');
  assert.equal(aliceVerdict.attribution.teamName, 'Acme Engineering');
  assert.equal(aliceVerdict.attribution.subKeyId, 'sub_alice01');
  assert.equal(aliceVerdict.attribution.subKeyLabel, 'Alice Chen');
  assert.equal(aliceVerdict.attribution.parentKeyPrefix, parentPrefix);

  // 2. Public request with Team parent key succeeds with scope='team'
  const teamVerdict = evaluateInboundAccess(makeReq({
    headers: { 'cf-connecting-ip': '198.51.100.12', authorization: `Bearer ${teamParentKey}` }
  }));
  assert.equal(teamVerdict.allow, true);
  assert.equal(teamVerdict.attribution.scope, 'team');
  assert.equal(teamVerdict.attribution.teamId, 'team_acme01');

  // 3. Expired sub-key fails closed 401
  const expVerdict = evaluateInboundAccess(makeReq({
    headers: { 'cf-connecting-ip': '198.51.100.12', authorization: `Bearer ${expiredKey}` }
  }));
  assert.equal(expVerdict.allow, false);
  assert.equal(expVerdict.status, 401);

  // 4. Unknown/revoked sub-key fails closed 401 & flags maybeUnknownScopedKey for throttled refresh
  const unkVerdict = evaluateInboundAccess(makeReq({
    headers: { 'cf-connecting-ip': '198.51.100.12', authorization: `Bearer ${unknownKey}` }
  }));
  assert.equal(unkVerdict.allow, false);
  assert.equal(unkVerdict.status, 401);
  assert.equal(unkVerdict.maybeUnknownScopedKey, true);

  // 5. Loopback request carrying Alice's sub-key also resolves verified attribution (Pro local multi-agent tracking)
  const localVerdict = evaluateInboundAccess(makeReq({
    headers: { authorization: `Bearer ${aliceKey}` },
    remoteAddress: '127.0.0.1'
  }));
  assert.equal(localVerdict.allow, true);
  assert.equal(localVerdict.attribution.subKeyLabel, 'Alice Chen');

  // 6. Tampered lease (changing Alice's label without re-signing ML-DSA-65) fails closed 401/503!
  const tampered = structuredClone(persisted);
  tampered.lease.scopedInferenceKeys[1].label = 'TAMPERED_OWNER';
  savePersistedAccountLease(tampered);
  assert.equal(evaluateAccountLeaseStatus().valid, false);
  const tamperedVerdict = evaluateInboundAccess(makeReq({
    headers: { 'cf-connecting-ip': '198.51.100.12', authorization: `Bearer ${aliceKey}` }
  }));
  assert.equal(tamperedVerdict.allow, false);

  // 7. Free tier lease fails closed 403 even with matching sub-key hash
  savePersistedAccountLease(buildSignedLease({
    tier: 'free',
    remoteBridge: false,
    scopedInferenceKeys: persisted.lease.scopedInferenceKeys
  }));
  const freeVerdict = evaluateInboundAccess(makeReq({
    headers: { 'cf-connecting-ip': '198.51.100.12', authorization: `Bearer ${aliceKey}` }
  }));
  assert.equal(freeVerdict.allow, false);
  assert.equal(freeVerdict.status, 403);
});

test('trajectories persist verified team/member attribution, filter by ?team & ?member, and compute Team/Member overview rollups', () => {
  clearTrajectories();

  const emit = ({ attribution, model, provider, status, promptTokens, completionTokens, costTotal }) => {
    const t = new TrajectoryTracker(
      {
        client: 'openai-sdk',
        clientSource: 'user-agent',
        attribution,
        presentedModel: 'local-router/fallback-models',
        routeKind: 'fallback',
        routeId: 'fallback-models'
      },
      { model: 'local-router/fallback-models', messages: [{ role: 'user', content: 'CANARY_TEAM_SECRET_PROMPT_4421' }] }
    );
    t.addStage({
      stage: 'pass-1-step-1',
      targetModel: `${provider}-${model}`,
      provider,
      actualModel: model,
      attempt: 1,
      stageAttempts: 1,
      outcome: status === 200 ? 'answered' : 'failed',
      status,
      ms: 42
    });
    t.finish({
      status,
      durationMs: 42,
      provider,
      model,
      promptTokens,
      completionTokens,
      cachedTokens: 20,
      costTotal
    });
  };

  const aliceAttr = {
    scope: 'subkey',
    teamId: 'team_acme',
    teamName: 'Acme Engineering',
    teamSlug: 'acme-engineering',
    parentKeyPrefix: ['lrk', 'tm', '111111...aaaa'].join('_'),
    subKeyId: 'sub_alice',
    subKeyLabel: 'Alice Chen',
    roleTag: 'employee',
    keyPrefix: ['lrk', 'sk', '222222...bbbb'].join('_')
  };
  const bobAttr = {
    scope: 'subkey',
    teamId: 'team_acme',
    teamName: 'Acme Engineering',
    teamSlug: 'acme-engineering',
    parentKeyPrefix: ['lrk', 'tm', '111111...aaaa'].join('_'),
    subKeyId: 'sub_bob',
    subKeyLabel: 'Bob Agent',
    roleTag: 'agent',
    keyPrefix: ['lrk', 'sk', '333333...cccc'].join('_')
  };
  const proAttr = {
    scope: 'subkey',
    teamId: 'team_personal',
    teamName: 'Personal Machines',
    teamSlug: 'personal-machines',
    parentKeyPrefix: ['lrk', 'tm', '999999...ffff'].join('_'),
    subKeyId: 'sub_hermes',
    subKeyLabel: 'hermes-macbook',
    roleTag: 'machine',
    keyPrefix: ['lrk', 'sk', '888888...eeee'].join('_')
  };

  emit({ attribution: aliceAttr, provider: 'zai', model: 'glm-5.4', status: 200, promptTokens: 200, completionTokens: 80, costTotal: 0.002 });
  emit({ attribution: aliceAttr, provider: 'zai', model: 'glm-5.4', status: 200, promptTokens: 300, completionTokens: 120, costTotal: 0.003 });
  emit({ attribution: bobAttr, provider: 'zenmux', model: 'deepseek-v4.1-flash', status: 500, promptTokens: 100, completionTokens: 0, costTotal: 0 });
  emit({ attribution: proAttr, provider: 'zai', model: 'glm-5.4', status: 200, promptTokens: 150, completionTokens: 50, costTotal: 0.001 });
  emit({ attribution: undefined, provider: 'zai', model: 'glm-5.4', status: 200, promptTokens: 50, completionTokens: 10, costTotal: 0 });

  // Filtering
  const acmeOnly = listTrajectorySummaries({ team: 'acme-engineering' });
  assert.equal(acmeOnly.length, 3);
  const aliceOnly = listTrajectorySummaries({ team: 'acme-engineering', member: 'sub_alice' });
  assert.equal(aliceOnly.length, 2);
  assert.equal(aliceOnly[0].attribution?.subKeyLabel, 'Alice Chen');

  // Overview rollups
  const overview = analyzeTeamTrajectories();
  assert.equal(overview.totalRecords, 5);
  assert.equal(overview.attributedRecords, 4);
  assert.equal(overview.unattributedRecords, 1);
  assert.equal(overview.teams.length, 2);

  const acme = overview.teams.find((t) => t.teamId === 'team_acme');
  assert.ok(acme);
  assert.equal(acme.requests, 3);
  assert.equal(acme.succeeded, 2);
  assert.equal(acme.failed, 1);
  assert.equal(acme.memberCount, 2);
  assert.equal(acme.totalTokens, 800);
  const aliceSummary = acme.members.find((m) => m.subKeyId === 'sub_alice');
  assert.equal(aliceSummary.requests, 2);
  assert.equal(aliceSummary.successRate, 100);
  assert.equal(aliceSummary.topModels[0].model, 'zai/glm-5.4');

  // Zero plaintext prompt on disk
  const rawDisk = fs.readFileSync(path.join(trajDir, 'trajectories.jsonl'), 'utf8');
  assert.equal(rawDisk.includes('CANARY_TEAM_SECRET_PROMPT_4421'), false);
});

test('HTTP server enforces team sub-key on public tunnel path and exposes GET /api/trajectories/teams', async () => {
  const srvHome = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-team-srv-'));
  const srvCfg = path.join(srvHome, '.config', 'local-router');
  const srvTraj = path.join(srvCfg, 'trajectories');
  const mockServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.url?.includes('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'glm-5.4', object: 'model', context_length: 1000000, max_output_tokens: 131072 }] }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-team-ok',
        object: 'chat.completion',
        model: 'glm-5.4',
        choices: [{ index: 0, message: { role: 'assistant', content: 'TEAM_SCOPED_REPLY_OK' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 45, completion_tokens: 15, total_tokens: 60 }
      }));
    });
  });

  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const mockPort = mockServer.address().port;
  const routerPort = String(29810 + Math.floor(Math.random() * 120));
  const baseUrl = `http://127.0.0.1:${routerPort}`;
  let child = null;

  try {
    // Seed a valid ML-DSA-65 signed lease bound to srvHome's identity before booting the server
    const prevCfg = process.env.LOCAL_ROUTER_CONFIG_DIR;
    const prevTraj = process.env.LOCAL_ROUTER_TRAJECTORY_DIR;
    const prevHw = process.env.LOCAL_ROUTER_MACHINE_ID_OVERRIDE;
    process.env.LOCAL_ROUTER_CONFIG_DIR = srvCfg;
    process.env.LOCAL_ROUTER_TRAJECTORY_DIR = srvTraj;
    process.env.LOCAL_ROUTER_MACHINE_ID_OVERRIDE = 'srv-team-machine-0002';

    const empKey = `lrk_sk_${crypto.randomBytes(32).toString('hex')}`;
    const empPrefix = `lrk_sk_${empKey.slice(7, 13)}...${empKey.slice(-4)}`;
    savePersistedAccountLease(buildSignedLease({
      tier: 'business',
      remoteBridge: true,
      scopedInferenceKeys: [{
        scope: 'subkey',
        keyHash: bridgeKeyHash(empKey),
        keyPrefix: empPrefix,
        teamId: 'team_e2e',
        teamName: 'E2E Org',
        teamSlug: 'e2e-org',
        parentKeyPrefix: ['lrk', 'tm', '000000...9999'].join('_'),
        keyId: 'sub_e2e_alice',
        label: 'Alice E2E',
        roleTag: 'employee'
      }]
    }));

    process.env.LOCAL_ROUTER_CONFIG_DIR = prevCfg;
    process.env.LOCAL_ROUTER_TRAJECTORY_DIR = prevTraj;
    process.env.LOCAL_ROUTER_MACHINE_ID_OVERRIDE = prevHw;

    child = spawn(process.execPath, ['build/index.js'], {
      cwd: process.cwd(),
      env: {
        ...scrubbedEnv(),
        HOME: srvHome,
        USERPROFILE: srvHome,
        LOCAL_ROUTER_CONFIG_DIR: srvCfg,
        LOCAL_ROUTER_TRAJECTORY_DIR: srvTraj,
        LOCAL_ROUTER_MACHINE_ID_OVERRIDE: 'srv-team-machine-0002',
        PORT: routerPort,
        LOCAL_ROUTER_SKIP_PQC_LOAD: 'true',
        LOCAL_ROUTER_SKIP_OLLAMA_ENSURE: 'true',
        LOCAL_ROUTER_DEV: 'true',
        LOCAL_ROUTER_PROVIDER_ZAI_BASE_URL: `http://127.0.0.1:${mockPort}/v1`
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    for (let i = 0; i < 80; i += 1) {
      try { if ((await fetch(`${baseUrl}/api/version`)).ok) break; } catch { /* wait */ }
      await delay(100);
    }

    await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'zai', apiKey: ['srv', 'zai', 'token', '01'].join('-') })
    });

    // Public tunnel call with wrong key -> 401
    const badRes = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.55',
        Authorization: `Bearer lrk_sk_${'0'.repeat(64)}`
      },
      body: JSON.stringify({ model: 'zai-glm-5.4', messages: [{ role: 'user', content: 'no' }] })
    });
    assert.equal(badRes.status, 401);

    // Public tunnel call with valid employee sub-key -> 200 & attributed in encrypted v4 trace!
    const okRes = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.55',
        Authorization: `Bearer ${empKey}`
      },
      body: JSON.stringify({ model: 'zai-glm-5.4', messages: [{ role: 'user', content: 'hello team' }] })
    });
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.choices[0].message.content, 'TEAM_SCOPED_REPLY_OK');

    // Public tunnel client CANNOT reach admin /api/trajectories/teams (403 local access only)
    const pubAdmin = await fetch(`${baseUrl}/api/trajectories/teams`, {
      headers: { 'CF-Connecting-IP': '198.51.100.55', Authorization: `Bearer ${empKey}` }
    });
    assert.equal(pubAdmin.status, 403);

    // Loopback admin inspects /api/trajectories/teams -> sees E2E Org -> Alice E2E!
    await delay(100);
    const teamsOverview = await (await fetch(`${baseUrl}/api/trajectories/teams`)).json();
    assert.equal(teamsOverview.attributedRecords, 1);
    assert.equal(teamsOverview.teams[0].teamName, 'E2E Org');
    assert.equal(teamsOverview.teams[0].members[0].label, 'Alice E2E');
    assert.equal(teamsOverview.teams[0].members[0].totalTokens, 60);

    // Filtered trajectories endpoint returns Alice's attributed record
    const filtered = await (await fetch(`${baseUrl}/api/trajectories?team=e2e-org&member=sub_e2e_alice`)).json();
    assert.equal(filtered.trajectories.length, 1);
    assert.equal(filtered.trajectories[0].attribution.subKeyLabel, 'Alice E2E');

    // Verify rendered /config/account & /config/trajectories carry Business UX parity + zero-error DOM guards
    const acctHtml = await (await fetch(`${baseUrl}/config/account`)).text();
    assert.ok(acctHtml.includes('Copy Setup Kit'), 'account UI must include Copy Setup Kit');
    assert.ok(acctHtml.includes('Rotate Parent Key'), 'account UI must include Rotate Parent Key');
    assert.ok(acctHtml.includes('Promise.allSettled'), 'account UI must hydrate cards in parallel');
    assert.ok(acctHtml.includes('/config/trajectories?team='), 'account UI must deep-link teams to trajectories');
    assert.ok(acctHtml.includes("if (document.getElementById('providerSelect'))"), 'layout must gate loadProviderConfigs by providerSelect');
    assert.ok(acctHtml.includes("if (document.getElementById('catalog'))"), 'layout must gate loadCatalog/loadModelSource by catalog');

    const trajHtml = await (await fetch(`${baseUrl}/config/trajectories`)).text();
    assert.ok(trajHtml.includes('applyTeamTrajectoryFilter'), 'trajectories UI must support clickable team/member overview filtering');
    assert.ok(trajHtml.includes('/config/account#acctTeamsCard'), 'trajectories UI must link to #acctTeamsCard');
  } finally {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await once(child, 'exit').catch(() => undefined);
    }
    mockServer.close();
    fs.rmSync(srvHome, { recursive: true, force: true });
  }
});
