/**
 * fallback-cloud-sync.ts — Hybrid FIPS 203 ML-KEM-768 + AES-256-GCM multi-device
 * cloud sync for Local Router's credential-free fallback-models configuration.
 *
 * Security invariants:
 *   1. Zero plaintext on server: payloads are encrypted client-side with a fresh
 *      256-bit CEK (AES-256-GCM, 96-bit nonce, AAD-pinned to account + blob + revision).
 *   2. Zero extra passphrase: CEK is encapsulated per active paired device using
 *      FIPS 203 ML-KEM-768. Each recipient's public key is structurally validated
 *      AND verified against its paired SHA3-256 `devicePubHash` (prevents key
 *      substitution by a compromised server).
 *   3. Forward-safe revocation: revoked devices are omitted on every subsequent push.
 *   4. No secret leakage: fallback sync blobs (`kind: "config"`) carry ONLY
 *      `fallbackModelsText`, `routes`, and monotonic LWW metadata — never API keys,
 *      OAuth tokens, or provider caches.
 *   5. Deterministic LWW convergence: (updatedAt epoch ms, revision, originDeviceId).
 *      An empty unauthored chain (0 steps, revision 0) NEVER overwrites a non-empty
 *      account chain.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { machineConfigPath } from './config-paths';
import type { FallbackSyncMeta, RouterSettings } from './config-persistence';
import {
  buildFallbackBundle,
  FALLBACK_BUNDLE_SCHEMA,
  parseChainText,
  parseFallbackBundle,
  sanitizePortableSubscriptionLimits,
  type PortableRoute
} from './fallback-config-bundle';
import type { ProviderSubscriptionLimitOverride } from './usage-policy-table';
import {
  base64urlDecode,
  base64urlEncode,
  computeDevicePubHash,
  controlPlaneFetch,
  ensureDevicePqcIdentity,
  evaluateAccountLeaseStatus,
  isValidMlKemPublicKeyB64,
  listAccountDevices,
  loadPersistedAccountLease,
  unwrapSecretWithClientKey,
  type DevicePqcIdentity,
  type RemoteTiedDevice
} from './pqc-entitlement';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ml_kem768 } = require('@noble/post-quantum/ml-kem.js') as {
  ml_kem768: {
    encapsulate: (publicKey: Uint8Array) => { cipherText: Uint8Array; sharedSecret: Uint8Array };
    decapsulate: (cipherText: Uint8Array, secretKey: Uint8Array) => Uint8Array;
  };
};

export const FALLBACK_SYNC_BLOB_NAME = 'fallback-models-v1';
export const FALLBACK_SYNC_ENVELOPE_SCHEMA = 'local-router-sync-envelope/v1' as const;
export const FALLBACK_SYNC_PAYLOAD_SCHEMA = 'local-router-fallback-sync/v1' as const;
export const SYNC_SETTINGS_FILE = 'sync-settings.json';
const SYNC_WRAP_DOMAIN = 'lr-sync-wrap-v1';
const SYNC_CEK_AAD_DOMAIN = 'lr-sync-cek-v1';
const SYNC_BODY_AAD_DOMAIN = 'local-router-sync-v1';
const AES_NONCE_BYTES = 12;
const AES_TAG_BYTES = 16;
const CEK_BYTES = 32;
const SALT_BYTES = 16;
const MAX_RECIPIENTS = 64;

export interface SyncRecipient {
  deviceId: string;
  devicePubHash: string;
  mlKemPublicKey: string;
}

export interface WrappedRecipientEntry {
  deviceId: string;
  devicePubHash: string;
  encB64: string;
  nonceB64: string;
  wrappedCekB64: string;
}

export interface MultiRecipientSyncEnvelope {
  schema: typeof FALLBACK_SYNC_ENVELOPE_SCHEMA;
  blobName: string;
  accountId: string;
  meta: FallbackSyncMeta;
  payloadNonceB64: string;
  payloadCiphertextB64: string;
  recipients: WrappedRecipientEntry[];
}

export interface FallbackSyncPayload {
  schema: typeof FALLBACK_SYNC_PAYLOAD_SCHEMA;
  meta: FallbackSyncMeta;
  fallbackModelsText: string;
  routes: PortableRoute[];
  /** Operator subscription window toggles & hours only — free-text `note` is stripped before cloud encryption. */
  providerSubscriptionLimits?: Record<string, ProviderSubscriptionLimitOverride>;
}

export interface SyncSettings {
  autoSync: boolean;
  intervalSeconds: number;
  lastSyncAt: string | null;
  lastSyncAction: 'pushed' | 'pulled' | 'in-sync' | 'skipped' | 'error' | null;
  lastSyncDetail: string | null;
  lastSyncError: string | null;
  lastRemoteMeta: FallbackSyncMeta | null;
  lastSyncedDeviceCount: number;
  lastBlobBytes: number;
}

export interface SyncResult {
  ok: boolean;
  action: 'pushed' | 'pulled' | 'in-sync' | 'skipped';
  reason?: string;
  meta?: FallbackSyncMeta;
  remoteMeta?: FallbackSyncMeta | null;
  recipientCount?: number;
  skippedRecipients?: number;
  blobBytes?: number;
  maxBlobBytes?: number;
  tier?: string;
  error?: string;
}

export const DEFAULT_SYNC_SETTINGS: SyncSettings = {
  autoSync: true,
  intervalSeconds: 300,
  lastSyncAt: null,
  lastSyncAction: null,
  lastSyncDetail: null,
  lastSyncError: null,
  lastRemoteMeta: null,
  lastSyncedDeviceCount: 0,
  lastBlobBytes: 0
};

function sha3Bytes(parts: Array<Buffer | Uint8Array | string>): Buffer {
  const hash = createHash('sha3-256');
  for (const part of parts) {
    hash.update(typeof part === 'string' ? Buffer.from(part, 'utf8') : Buffer.from(part));
  }
  return hash.digest();
}

function aesGcmEncrypt(key: Buffer, nonce: Buffer, plaintext: Buffer, aad: Buffer): Buffer {
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([ct, tag]);
}

function aesGcmDecrypt(key: Buffer, nonce: Buffer, ciphertextWithTag: Buffer, aad: Buffer): Buffer {
  if (ciphertextWithTag.length < AES_TAG_BYTES) {
    throw new Error('ciphertext truncated');
  }
  const ct = ciphertextWithTag.subarray(0, ciphertextWithTag.length - AES_TAG_BYTES);
  const tag = ciphertextWithTag.subarray(ciphertextWithTag.length - AES_TAG_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

export function normalizeFallbackSyncMeta(raw: unknown, fallbackDeviceId = 'unknown'): FallbackSyncMeta {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawTs = typeof obj.updatedAt === 'string' ? obj.updatedAt.trim() : '';
  const parsedMs = rawTs ? Date.parse(rawTs) : NaN;
  const updatedAt = Number.isFinite(parsedMs) ? new Date(parsedMs).toISOString() : new Date(0).toISOString();
  const revNum = typeof obj.revision === 'number' && Number.isFinite(obj.revision) && obj.revision >= 0
    ? Math.floor(obj.revision)
    : 0;
  const originDeviceId = typeof obj.originDeviceId === 'string' && obj.originDeviceId.trim()
    ? obj.originDeviceId.trim().slice(0, 80)
    : fallbackDeviceId;
  return { updatedAt, revision: revNum, originDeviceId };
}

/**
 * Deterministic Last-Write-Wins (LWW) ordering across machines.
 * Returns >0 if `a` is newer than `b`, <0 if `b` is newer than `a`, 0 if equal.
 */
export function compareSyncMeta(a: FallbackSyncMeta, b: FallbackSyncMeta): number {
  const ta = Date.parse(a.updatedAt);
  const tb = Date.parse(b.updatedAt);
  const validA = Number.isFinite(ta) ? ta : 0;
  const validB = Number.isFinite(tb) ? tb : 0;
  if (validA !== validB) return validA > validB ? 1 : -1;
  if (a.revision !== b.revision) return a.revision > b.revision ? 1 : -1;
  if (a.originDeviceId !== b.originDeviceId) {
    return a.originDeviceId > b.originDeviceId ? 1 : -1;
  }
  return 0;
}

/** Compute the next strictly monotonic local metadata value. */
export function nextFallbackSyncMeta(previous: FallbackSyncMeta | undefined, originDeviceId: string): FallbackSyncMeta {
  const nowMs = Date.now();
  const prevMs = previous ? Date.parse(previous.updatedAt) : 0;
  const nextMs = Number.isFinite(prevMs) && nowMs <= prevMs ? prevMs + 1 : nowMs;
  const nextRev = previous && Number.isFinite(previous.revision) ? Math.floor(previous.revision) + 1 : 1;
  return {
    updatedAt: new Date(nextMs).toISOString(),
    revision: nextRev,
    originDeviceId: String(originDeviceId || 'local').trim().slice(0, 80)
  };
}

export function isFallbackStateEmpty(settings: RouterSettings): boolean {
  const textSteps = parseChainText(settings.fallbackModelsText || '').length;
  const sysRoute = (settings.routes || []).find((r) => r.id === 'fallback-models');
  const routeSteps = Array.isArray(sysRoute?.models) ? sysRoute.models.length : 0;
  const rev = settings.fallbackMeta?.revision || 0;
  return textSteps === 0 && routeSteps === 0 && rev === 0;
}

/** Validate a recipient's ML-KEM-768 public key and verify it matches its pinned devicePubHash. */
export function verifySyncRecipient(candidate: Partial<SyncRecipient>): SyncRecipient | null {
  const deviceId = typeof candidate.deviceId === 'string' ? candidate.deviceId.trim() : '';
  const devicePubHash = typeof candidate.devicePubHash === 'string' ? candidate.devicePubHash.trim().toLowerCase() : '';
  const mlKemPublicKey = typeof candidate.mlKemPublicKey === 'string' ? candidate.mlKemPublicKey.trim() : '';
  if (!deviceId || !devicePubHash || !mlKemPublicKey) return null;
  if (!isValidMlKemPublicKeyB64(mlKemPublicKey)) return null;
  const recomputed = computeDevicePubHash(mlKemPublicKey);
  if (!recomputed || recomputed !== devicePubHash) return null;
  return { deviceId, devicePubHash, mlKemPublicKey };
}

function bodyAad(accountId: string, blobName: string, revision: number): Buffer {
  return Buffer.from(`${SYNC_BODY_AAD_DOMAIN}|${accountId}|${blobName}|${revision}`, 'utf8');
}

function cekAad(deviceId: string, devicePubHash: string): Buffer {
  return Buffer.from(`${SYNC_CEK_AAD_DOMAIN}|${deviceId}|${devicePubHash}`, 'utf8');
}

function deriveWrapKey(sharedSecret: Uint8Array, devicePubHash: string, salt: Buffer): Buffer {
  return sha3Bytes([SYNC_WRAP_DOMAIN, '|', sharedSecret, '|', devicePubHash, '|', salt]);
}

/**
 * Encrypt a credential-free fallback config payload into a multi-recipient
 * FIPS 203 ML-KEM-768 + AES-256-GCM envelope suitable for `/api/v1/sync/config`.
 */
export function encryptFallbackEnvelope(input: {
  accountId: string;
  blobName?: string;
  settings: RouterSettings;
  meta: FallbackSyncMeta;
  recipients: SyncRecipient[];
}): { ciphertextB64: string; nonceB64: string; saltB64: string; bytes: number; recipientCount: number } {
  const blobName = input.blobName || FALLBACK_SYNC_BLOB_NAME;
  const verifiedRecipients: SyncRecipient[] = [];
  const seen = new Set<string>();
  for (const r of input.recipients) {
    if (verifiedRecipients.length >= MAX_RECIPIENTS) break;
    const ok = verifySyncRecipient(r);
    if (!ok || seen.has(ok.deviceId)) continue;
    seen.add(ok.deviceId);
    verifiedRecipients.push(ok);
  }
  if (verifiedRecipients.length === 0) {
    throw new Error('No verified ML-KEM-768 recipient devices available for encryption.');
  }

  // Strip operator free-text `note` before encrypting into cloud sync blobs
  // (privacy boundary: only enabled boolean + numeric windowHours travel).
  const portable = buildFallbackBundle(input.settings, { stripNotes: true });
  const payload: FallbackSyncPayload = {
    schema: FALLBACK_SYNC_PAYLOAD_SCHEMA,
    meta: normalizeFallbackSyncMeta(input.meta, input.meta.originDeviceId),
    fallbackModelsText: portable.fallbackModelsText,
    routes: portable.routes,
    ...(portable.providerSubscriptionLimits
      ? { providerSubscriptionLimits: portable.providerSubscriptionLimits }
      : {})
  };

  const cek = randomBytes(CEK_BYTES);
  const payloadNonce = randomBytes(AES_NONCE_BYTES);
  const envelopeNonce = randomBytes(AES_NONCE_BYTES); // outer transport field required by /api/v1/sync/config
  const salt = randomBytes(SALT_BYTES);

  try {
    const payloadCt = aesGcmEncrypt(
      cek,
      payloadNonce,
      Buffer.from(JSON.stringify(payload), 'utf8'),
      bodyAad(input.accountId, blobName, payload.meta.revision)
    );

    const wrappedRecipients: WrappedRecipientEntry[] = [];
    for (const recipient of verifiedRecipients) {
      const pkBytes = base64urlDecode(recipient.mlKemPublicKey);
      const { cipherText, sharedSecret } = ml_kem768.encapsulate(pkBytes);
      const wrapKey = deriveWrapKey(sharedSecret, recipient.devicePubHash, salt);
      const wrapNonce = randomBytes(AES_NONCE_BYTES);
      const wrappedCek = aesGcmEncrypt(wrapKey, wrapNonce, cek, cekAad(recipient.deviceId, recipient.devicePubHash));
      wrappedRecipients.push({
        deviceId: recipient.deviceId,
        devicePubHash: recipient.devicePubHash,
        encB64: base64urlEncode(cipherText),
        nonceB64: base64urlEncode(wrapNonce),
        wrappedCekB64: base64urlEncode(wrappedCek)
      });
      wrapKey.fill(0);
    }

    const envelope: MultiRecipientSyncEnvelope = {
      schema: FALLBACK_SYNC_ENVELOPE_SCHEMA,
      blobName,
      accountId: input.accountId,
      meta: payload.meta,
      payloadNonceB64: base64urlEncode(payloadNonce),
      payloadCiphertextB64: base64urlEncode(payloadCt),
      recipients: wrappedRecipients
    };

    const envelopeBytes = Buffer.from(JSON.stringify(envelope), 'utf8');
    return {
      ciphertextB64: base64urlEncode(envelopeBytes),
      nonceB64: base64urlEncode(envelopeNonce),
      saltB64: base64urlEncode(salt),
      bytes: envelopeBytes.length,
      recipientCount: wrappedRecipients.length
    };
  } finally {
    cek.fill(0);
  }
}

/**
 * Decrypt a multi-recipient ML-KEM-768 envelope using this device's identity.
 * Validates schema, AAD, recipient hash, and fallback bundle shape (fail-closed).
 */
export function decryptFallbackEnvelope(input: {
  accountId: string;
  blobName?: string;
  ciphertextB64: string;
  saltB64: string;
  identity: DevicePqcIdentity;
}): {
  meta: FallbackSyncMeta;
  fallbackModelsText: string;
  routes: PortableRoute[];
  providerSubscriptionLimits?: Record<string, ProviderSubscriptionLimitOverride>;
} {
  const blobName = input.blobName || FALLBACK_SYNC_BLOB_NAME;
  const envelopeRaw = Buffer.from(base64urlDecode(input.ciphertextB64)).toString('utf8');
  const envelope = JSON.parse(envelopeRaw) as Partial<MultiRecipientSyncEnvelope>;

  if (!envelope || envelope.schema !== FALLBACK_SYNC_ENVELOPE_SCHEMA) {
    throw new Error('Unsupported sync envelope schema.');
  }
  if (envelope.blobName !== blobName || envelope.accountId !== input.accountId) {
    throw new Error('Sync envelope account or blob mismatch.');
  }
  if (!Array.isArray(envelope.recipients) || envelope.recipients.length === 0) {
    throw new Error('Sync envelope has no recipients.');
  }

  const slot = envelope.recipients.find(
    (entry) => entry && entry.deviceId === input.identity.deviceId && entry.devicePubHash === input.identity.devicePubHash
  );
  if (!slot) {
    throw new Error('This device is not a recipient of the synced config envelope.');
  }

  const salt = Buffer.from(base64urlDecode(input.saltB64));
  const skBytes = base64urlDecode(input.identity.secretKeyB64);
  const encBytes = base64urlDecode(slot.encB64);
  const sharedSecret = ml_kem768.decapsulate(encBytes, skBytes);
  const wrapKey = deriveWrapKey(sharedSecret, input.identity.devicePubHash, salt);
  let cek: Buffer | null = null;

  try {
    cek = aesGcmDecrypt(
      wrapKey,
      Buffer.from(base64urlDecode(slot.nonceB64)),
      Buffer.from(base64urlDecode(slot.wrappedCekB64)),
      cekAad(input.identity.deviceId, input.identity.devicePubHash)
    );
    if (cek.length !== CEK_BYTES) {
      throw new Error('Unwrapped content key has invalid length.');
    }

    const meta = normalizeFallbackSyncMeta(envelope.meta, 'unknown');
    const pt = aesGcmDecrypt(
      cek,
      Buffer.from(base64urlDecode(String(envelope.payloadNonceB64 || ''))),
      Buffer.from(base64urlDecode(String(envelope.payloadCiphertextB64 || ''))),
      bodyAad(input.accountId, blobName, meta.revision)
    );

    const payload = JSON.parse(pt.toString('utf8')) as Partial<FallbackSyncPayload>;
    if (!payload || payload.schema !== FALLBACK_SYNC_PAYLOAD_SCHEMA) {
      throw new Error('Invalid decrypted sync payload schema.');
    }

    // Re-validate the fallback chain using the strict portable bundle validator.
    const check = parseFallbackBundle(
      JSON.stringify({
        schema: FALLBACK_BUNDLE_SCHEMA,
        exportedAt: meta.updatedAt,
        fallbackModelsText: payload.fallbackModelsText,
        routes: payload.routes,
        ...(payload.providerSubscriptionLimits !== undefined
          ? { providerSubscriptionLimits: payload.providerSubscriptionLimits }
          : {})
      })
    );
    if (!check.ok) {
      throw new Error(`Decrypted fallback chain rejected: ${check.error}`);
    }

    const strippedLimits = sanitizePortableSubscriptionLimits(
      check.bundle.providerSubscriptionLimits,
      { stripNotes: true }
    );

    return {
      meta: normalizeFallbackSyncMeta(payload.meta, meta.originDeviceId),
      fallbackModelsText: check.bundle.fallbackModelsText,
      routes: check.bundle.routes,
      ...(strippedLimits ? { providerSubscriptionLimits: strippedLimits } : {})
    };
  } finally {
    wrapKey.fill(0);
    if (cek) cek.fill(0);
  }
}

export function loadSyncSettings(): SyncSettings {
  const filePath = machineConfigPath(SYNC_SETTINGS_FILE);
  try {
    if (!fs.existsSync(filePath)) return { ...DEFAULT_SYNC_SETTINGS };
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SYNC_SETTINGS };
    return {
      autoSync: parsed.autoSync !== false,
      intervalSeconds: typeof parsed.intervalSeconds === 'number' && parsed.intervalSeconds >= 30 && parsed.intervalSeconds <= 86400
        ? Math.floor(parsed.intervalSeconds)
        : DEFAULT_SYNC_SETTINGS.intervalSeconds,
      lastSyncAt: typeof parsed.lastSyncAt === 'string' ? parsed.lastSyncAt : null,
      lastSyncAction: parsed.lastSyncAction ?? null,
      lastSyncDetail: typeof parsed.lastSyncDetail === 'string' ? parsed.lastSyncDetail : null,
      lastSyncError: typeof parsed.lastSyncError === 'string' ? parsed.lastSyncError : null,
      lastRemoteMeta: parsed.lastRemoteMeta ? normalizeFallbackSyncMeta(parsed.lastRemoteMeta) : null,
      lastSyncedDeviceCount: typeof parsed.lastSyncedDeviceCount === 'number' ? parsed.lastSyncedDeviceCount : 0,
      lastBlobBytes: typeof parsed.lastBlobBytes === 'number' ? parsed.lastBlobBytes : 0
    };
  } catch {
    return { ...DEFAULT_SYNC_SETTINGS };
  }
}

export function saveSyncSettings(settings: SyncSettings): void {
  const filePath = machineConfigPath(SYNC_SETTINGS_FILE);
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
  fs.chmodSync(filePath, 0o600);
}

function recordSyncOutcome(result: SyncResult): SyncResult {
  try {
    const cur = loadSyncSettings();
    saveSyncSettings({
      ...cur,
      lastSyncAt: new Date().toISOString(),
      lastSyncAction: result.ok ? result.action : 'error',
      lastSyncDetail: result.reason || null,
      lastSyncError: result.ok ? null : (result.error || result.reason || 'sync_failed'),
      lastRemoteMeta: result.remoteMeta !== undefined ? result.remoteMeta : cur.lastRemoteMeta,
      lastSyncedDeviceCount: typeof result.recipientCount === 'number' ? result.recipientCount : cur.lastSyncedDeviceCount,
      lastBlobBytes: typeof result.blobBytes === 'number' ? result.blobBytes : cur.lastBlobBytes
    });
  } catch {
    // Recording sync telemetry must never crash the router.
  }
  return result;
}

function buildVerifiedRecipients(
  self: DevicePqcIdentity,
  remoteDevices: RemoteTiedDevice[]
): { recipients: SyncRecipient[]; skipped: number } {
  const out: SyncRecipient[] = [
    { deviceId: self.deviceId, devicePubHash: self.devicePubHash, mlKemPublicKey: self.publicKeyB64 }
  ];
  const seen = new Set<string>([self.deviceId]);
  let skipped = 0;

  for (const d of remoteDevices) {
    if (!d || typeof d.deviceId !== 'string' || seen.has(d.deviceId)) continue;
    const rawKey = (d as any).mlKemPublicKey;
    const verified = verifySyncRecipient({
      deviceId: d.deviceId,
      devicePubHash: d.devicePubHash || '',
      mlKemPublicKey: typeof rawKey === 'string' ? rawKey : ''
    });
    if (verified) {
      out.push(verified);
      seen.add(verified.deviceId);
    } else {
      skipped += 1;
    }
  }
  return { recipients: out, skipped };
}

/**
 * Synchronize this machine's `fallback-models` config with all connected
 * machines on the paired account using encrypted ML-KEM-768 blobs.
 */

/**
 * Fetch helper that retries once on transient gateway/network errors
 * (500/502/503/504, socket/DNS/IPv6 drops) with IPv4 fallback when using the
 * global `fetch`. Never retries 4xx auth/validation responses.
 */
export async function fetchWithSyncRetry(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  options: { maxRetries?: number; retryDelayMs?: number } = {}
): Promise<Response> {
  return controlPlaneFetch(url, init, {
    ...(fetchFn !== fetch ? { fetchImpl: fetchFn } : {}),
    ...(options.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
    ...(options.retryDelayMs !== undefined ? { retryDelayMs: options.retryDelayMs } : {})
  });
}

export async function syncFallbackWithAccount(options: {
  mode?: 'auto' | 'push' | 'pull';
  getLocalSettings: () => RouterSettings;
  applyRemoteSettings: (incoming: {
    fallbackModelsText: string;
    routes: PortableRoute[];
    meta: FallbackSyncMeta;
    providerSubscriptionLimits?: Record<string, ProviderSubscriptionLimitOverride>;
  }) => void;
  onPushMetaCommitted?: (meta: FallbackSyncMeta) => void;
  fetchImpl?: typeof fetch;
  retryDelayMs?: number;
}): Promise<SyncResult> {
  const mode = options.mode || 'auto';
  const retryOpts = options.retryDelayMs !== undefined ? { retryDelayMs: options.retryDelayMs } : undefined;
  const leaseStatus = evaluateAccountLeaseStatus();
  if (!leaseStatus.paired) {
    return recordSyncOutcome({ ok: false, action: 'skipped', reason: 'not_paired', error: 'Pair this machine with your account first.' });
  }
  if (!leaseStatus.valid || !leaseStatus.entitlements) {
    return recordSyncOutcome({
      ok: false,
      action: 'skipped',
      reason: leaseStatus.reason || 'lease_invalid',
      error: `Account lease is not active (${leaseStatus.reason || 'invalid'}). Refresh or re-pair on /config/account.`
    });
  }
  if (!leaseStatus.entitlements.cloudSync) {
    return recordSyncOutcome({
      ok: false,
      action: 'skipped',
      reason: 'cloud_sync_disabled',
      tier: leaseStatus.tier,
      error: 'Cloud sync is disabled for this account tier.'
    });
  }

  const persisted = loadPersistedAccountLease();
  if (!persisted?.wrappedAccessSecret) {
    return recordSyncOutcome({
      ok: false,
      action: 'skipped',
      reason: 'missing_wrapped_secret',
      error: 'No ML-KEM-768 wrapped account credential stored — re-pair this machine.'
    });
  }

  const identity = ensureDevicePqcIdentity();
  const baseUrl = persisted.controlPlaneUrl.replace(/\/+$/, '');
  const bearerSecret = unwrapSecretWithClientKey(identity.secretKeyB64, persisted.wrappedAccessSecret);
  const fetchFn = options.fetchImpl || fetch;
  const authHeaders = { authorization: `Bearer ${bearerSecret}` };
  const accountId = persisted.lease?.accountId || '';
  if (!accountId) {
    return recordSyncOutcome({ ok: false, action: 'skipped', reason: 'missing_account_id', error: 'Lease is missing accountId.' });
  }

  try {
    // 1. Discover sibling devices and existing sync blobs sequentially so we do
    //    not issue concurrent requests against the same rate-limit bucket.
    //    If reading devices fails transiently, still allow read-only `pull`
    //    (and `auto` when remote is newer); only fail closed before pushing
    //    so active siblings are never silently omitted from recipients.
    let deviceList: Awaited<ReturnType<typeof listAccountDevices>> | null = null;
    let deviceListError: unknown = null;
    if (mode !== 'pull') {
      try {
        deviceList = await listAccountDevices({
          fetchImpl: fetchFn,
          ...(retryOpts ? retryOpts : {})
        });
      } catch (err) {
        deviceListError = err;
        if (mode === 'push') throw err;
      }
    }
    const blobsRes = await fetchWithSyncRetry(
      fetchFn,
      `${baseUrl}/api/v1/sync/config`,
      { method: 'GET', headers: authHeaders },
      retryOpts
    );
    const blobsBody = (await blobsRes.json().catch(() => ({}))) as Record<string, any>;
    if (!blobsRes.ok) {
      return recordSyncOutcome({
        ok: false,
        action: 'skipped',
        reason: `sync_list_http_${blobsRes.status}`,
        error: String(blobsBody.error || `Failed to list cloud sync blobs (HTTP ${blobsRes.status}).`)
      });
    }

    const quotas = blobsBody.quotas || leaseStatus.entitlements;
    const allBlobs = Array.isArray(blobsBody.blobs) ? blobsBody.blobs : [];
    const fallbackBlobs = allBlobs.filter((b: any) => b && b.name === FALLBACK_SYNC_BLOB_NAME);

    // 2. Fetch and decrypt readable `fallback-models-v1` blobs; choose LWW winner.
    let bestRemote: {
      meta: FallbackSyncMeta;
      fallbackModelsText: string;
      routes: PortableRoute[];
      providerSubscriptionLimits?: Record<string, ProviderSubscriptionLimitOverride>;
    } | null = null;
    for (const metaRow of fallbackBlobs) {
      try {
        const getRes = await fetchWithSyncRetry(
          fetchFn,
          `${baseUrl}/api/v1/sync/config/${encodeURIComponent(String(metaRow.id))}`,
          { method: 'GET', headers: authHeaders },
          retryOpts
        );
        if (!getRes.ok) continue;
        const blob = (await getRes.json().catch(() => null)) as Record<string, any> | null;
        if (!blob?.ciphertextB64 || !blob?.saltB64) continue;
        const decrypted = decryptFallbackEnvelope({
          accountId,
          blobName: FALLBACK_SYNC_BLOB_NAME,
          ciphertextB64: String(blob.ciphertextB64),
          saltB64: String(blob.saltB64),
          identity
        });
        if (!bestRemote || compareSyncMeta(decrypted.meta, bestRemote.meta) > 0) {
          bestRemote = decrypted;
        }
      } catch {
        // Ignore unreadable blob (e.g., created by older app format or before this device paired); keep checking others.
      }
    }

    // 3. Compare local vs best remote.
    const localSettings = options.getLocalSettings();
    const localMeta = normalizeFallbackSyncMeta(localSettings.fallbackMeta, identity.deviceId);
    const localEmpty = isFallbackStateEmpty(localSettings);

    const shouldPull =
      bestRemote !== null &&
      (mode === 'pull' || (mode === 'auto' && (localEmpty || compareSyncMeta(bestRemote.meta, localMeta) > 0)));

    if (shouldPull && bestRemote) {
      options.applyRemoteSettings({
        fallbackModelsText: bestRemote.fallbackModelsText,
        routes: bestRemote.routes,
        meta: bestRemote.meta,
        ...(bestRemote.providerSubscriptionLimits
          ? { providerSubscriptionLimits: bestRemote.providerSubscriptionLimits }
          : {})
      });
      return recordSyncOutcome({
        ok: true,
        action: 'pulled',
        reason: `Applied newer fallback-models config from ${bestRemote.meta.originDeviceId} (rev ${bestRemote.meta.revision}).`,
        meta: bestRemote.meta,
        remoteMeta: bestRemote.meta,
        tier: leaseStatus.tier
      });
    }

    const shouldPush =
      mode === 'push' ||
      (mode === 'auto' && !localEmpty && (!bestRemote || compareSyncMeta(localMeta, bestRemote.meta) > 0));

    if (!shouldPush) {
      return recordSyncOutcome({
        ok: true,
        action: 'in-sync',
        reason: bestRemote
          ? `Already synced at rev ${bestRemote.meta.revision} (origin ${bestRemote.meta.originDeviceId}).`
          : (localEmpty ? 'Local fallback chain is empty and no remote chain exists yet.' : 'No sync changes needed.'),
        meta: localMeta,
        remoteMeta: bestRemote?.meta ?? null,
        tier: leaseStatus.tier
      });
    }

    if (localEmpty && bestRemote && mode === 'push') {
      return recordSyncOutcome({
        ok: false,
        action: 'skipped',
        reason: 'empty_chain_guard',
        remoteMeta: bestRemote.meta,
        error: 'Refusing to overwrite non-empty account fallback chain with an empty local chain.'
      });
    }

    if (!deviceList) {
      throw deviceListError || new Error('Failed to load tied device list before pushing.');
    }

    // Explicit `Push Local` always advances past any older or clock-skewed
    // remote revision so sibling machines reliably accept this machine's config.
    const metaBumped = mode === 'push' && bestRemote !== null && compareSyncMeta(localMeta, bestRemote.meta) <= 0;
    const pushMeta = metaBumped
      ? nextFallbackSyncMeta(bestRemote!.meta, identity.deviceId)
      : (localSettings.fallbackMeta
          ? normalizeFallbackSyncMeta(localSettings.fallbackMeta, identity.deviceId)
          : nextFallbackSyncMeta(bestRemote?.meta, identity.deviceId));

    const { recipients, skipped } = buildVerifiedRecipients(identity, deviceList.devices);
    const encrypted = encryptFallbackEnvelope({
      accountId,
      blobName: FALLBACK_SYNC_BLOB_NAME,
      settings: localSettings,
      meta: pushMeta,
      recipients
    });

    const maxBytes = Number(quotas.maxBlobBytes || leaseStatus.entitlements.maxBlobBytes || 65_536);
    if (encrypted.bytes > maxBytes) {
      return recordSyncOutcome({
        ok: false,
        action: 'skipped',
        reason: 'blob_exceeds_tier_limit',
        blobBytes: encrypted.bytes,
        maxBlobBytes: maxBytes,
        tier: leaseStatus.tier,
        error: `Encrypted fallback config (${encrypted.bytes} bytes) exceeds ${leaseStatus.tier} tier limit (${maxBytes} bytes).`
      });
    }

    const putRes = await fetchWithSyncRetry(
      fetchFn,
      `${baseUrl}/api/v1/sync/config`,
      {
        method: 'PUT',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          deviceId: identity.deviceId,
          name: FALLBACK_SYNC_BLOB_NAME,
          kind: 'config',
          ciphertextB64: encrypted.ciphertextB64,
          nonceB64: encrypted.nonceB64,
          saltB64: encrypted.saltB64
        })
      },
      retryOpts
    );
    const putBody = (await putRes.json().catch(() => ({}))) as Record<string, any>;
    if (!putRes.ok) {
      return recordSyncOutcome({
        ok: false,
        action: 'skipped',
        reason: `sync_put_http_${putRes.status}`,
        error: String(putBody.error || `Failed to upload encrypted sync blob (HTTP ${putRes.status}).`)
      });
    }

    if ((metaBumped || !localSettings.fallbackMeta) && options.onPushMetaCommitted) {
      options.onPushMetaCommitted(pushMeta);
    }

    return recordSyncOutcome({
      ok: true,
      action: 'pushed',
      reason: skipped > 0
        ? `Synced rev ${pushMeta.revision} to ${encrypted.recipientCount} device(s); ${skipped} older/unverified sibling(s) skipped — update & click Refresh Tier & Lease on that machine, then re-sync.`
        : `Synced rev ${pushMeta.revision} to ${encrypted.recipientCount} verified device(s).`,
      meta: pushMeta,
      remoteMeta: pushMeta,
      recipientCount: encrypted.recipientCount,
      skippedRecipients: skipped,
      blobBytes: encrypted.bytes,
      maxBlobBytes: maxBytes,
      tier: leaseStatus.tier
    });
  } catch (error: any) {
    return recordSyncOutcome({
      ok: false,
      action: 'skipped',
      reason: 'sync_exception',
      error: String(error?.message || error)
    });
  }
}
