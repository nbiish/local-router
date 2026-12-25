/**
 * trace-crypto.ts — Machine-bound FIPS 203 ML-KEM-768 + SP 800-38D AES-256-GCM
 * encryption at rest for local trajectories, spill receipts, and expert logs.
 *
 * Security invariants:
 *   1. Zero plaintext prompt, response, thinking, tool-call, or outbound-body
 *      bytes on disk. Every JSONL line and spill blob is an authenticated
 *      `local-router-trace-envelope/v1` ciphertext.
 *   2. Per-store rotating daily 256-bit DEKs are encapsulated to this machine's
 *      persistent ML-KEM-768 identity (`device-pqc-identity.json`) and wrapped
 *      with AES-256-GCM using a SHA3-256 KDF + AAD bound to `machineIdHash`,
 *      `devicePubHash`, `storeKind`, and `keyId`.
 *   3. Every individual frame and gzip-compressed spill uses a fresh 96-bit
 *      random nonce and AES-256-GCM AAD bound to `machineIdHash | kind | id`.
 *   4. Fail closed: any modified ciphertext, nonce, keyId, id, kind, or
 *      cross-machine copy fails AEAD authentication and throws
 *      `TraceDecryptionError` — never returns partial or unverified bytes.
 *   5. Deterministic PII/secret scrubbing before error storage and redacted-by-
 *      default export helpers so bug reports never leak prompts or account IDs.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import {
  base64urlDecode,
  base64urlEncode,
  ensureDevicePqcIdentity,
  getHardwareMachineIdHash,
  type DevicePqcIdentity
} from './pqc-entitlement';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ml_kem768 } = require('@noble/post-quantum/ml-kem.js') as {
  ml_kem768: {
    encapsulate: (publicKey: Uint8Array) => { cipherText: Uint8Array; sharedSecret: Uint8Array };
    decapsulate: (cipherText: Uint8Array, secretKey: Uint8Array) => Uint8Array;
  };
};

export const TRACE_ENVELOPE_SCHEMA = 'local-router-trace-envelope/v1' as const;
export const TRACE_KEYRING_SCHEMA = 'local-router-trace-keyring/v1' as const;
export const TRACE_ENVELOPE_ALG = 'ML-KEM-768+AES-256-GCM' as const;
export const TRACE_KEYRING_FILENAME = 'trace-dek.pqc.json';

const DEK_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const SALT_BYTES = 16;
const MAX_DECOMPRESSED_SPILL_BYTES = 64 * 1024 * 1024; // 64 MiB anti-zip-bomb ceiling

export type TraceStoreKind = 'trajectory' | 'spill' | 'expert-log';

export interface WrappedTraceDekEntry {
  keyId: string;
  day: string;
  createdAt: string;
  deviceId: string;
  devicePubHash: string;
  storeKind: TraceStoreKind;
  encB64: string;
  saltB64: string;
  nonceB64: string;
  wrappedDekB64: string;
}

export interface TraceKeyringFile {
  schema: typeof TRACE_KEYRING_SCHEMA;
  algorithm: typeof TRACE_ENVELOPE_ALG;
  keys: WrappedTraceDekEntry[];
}

export interface EncryptedTraceEnvelope {
  schema: typeof TRACE_ENVELOPE_SCHEMA;
  alg: typeof TRACE_ENVELOPE_ALG;
  kind: TraceStoreKind;
  encoding: 'utf8' | 'gzip';
  keyId: string;
  id: string;
  nonceB64: string;
  ctB64: string;
}

export type TraceDecryptionErrorCode =
  | 'invalid_envelope'
  | 'kind_mismatch'
  | 'id_mismatch'
  | 'missing_key'
  | 'tampered_or_wrong_machine'
  | 'decompression_limit';

export class TraceDecryptionError extends Error {
  public readonly code: TraceDecryptionErrorCode;
  constructor(code: TraceDecryptionErrorCode, message: string) {
    super(message);
    this.name = 'TraceDecryptionError';
    this.code = code;
  }
}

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
  if (nonce.length !== NONCE_BYTES) {
    throw new TraceDecryptionError('invalid_envelope', 'Invalid AES-GCM nonce length.');
  }
  if (ciphertextWithTag.length < TAG_BYTES) {
    throw new TraceDecryptionError('invalid_envelope', 'Ciphertext truncated.');
  }
  const ct = ciphertextWithTag.subarray(0, ciphertextWithTag.length - TAG_BYTES);
  const tag = ciphertextWithTag.subarray(ciphertextWithTag.length - TAG_BYTES);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  } catch {
    throw new TraceDecryptionError(
      'tampered_or_wrong_machine',
      'AES-256-GCM authentication failed (ciphertext, nonce, or machineIdHash AAD mismatch).'
    );
  }
}

function deriveWrapKey(
  sharedSecret: Uint8Array,
  devicePubHash: string,
  machineIdHash: string,
  salt: Buffer
): Buffer {
  return sha3Bytes(['lr-trace-wrap-v1|', sharedSecret, '|', devicePubHash, '|', machineIdHash, '|', salt]);
}

function dekAad(machineIdHash: string, devicePubHash: string, storeKind: TraceStoreKind, keyId: string): Buffer {
  return Buffer.from(`lr-trace-dek-v1|${machineIdHash}|${devicePubHash}|${storeKind}|${keyId}`, 'utf8');
}

function frameAad(machineIdHash: string, kind: TraceStoreKind, id: string): Buffer {
  return Buffer.from(`lr-trace-frame-v1|${machineIdHash}|${kind}|${id}`, 'utf8');
}

function utcDayStamp(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

// In-memory DEK cache keyed by (keyringPath|machineIdHash|devicePubHash|storeKind|keyId).
// Never persists unwrapped DEKs to disk.
const dekCache = new Map<string, Buffer>();

export function clearTraceDekCache(): void {
  for (const buf of dekCache.values()) {
    buf.fill(0);
  }
  dekCache.clear();
}

function keyringPathFor(storeDir: string): string {
  return path.join(storeDir, TRACE_KEYRING_FILENAME);
}

function loadKeyringFile(storeDir: string): TraceKeyringFile {
  const filePath = keyringPathFor(storeDir);
  if (!fs.existsSync(filePath)) {
    return { schema: TRACE_KEYRING_SCHEMA, algorithm: TRACE_ENVELOPE_ALG, keys: [] };
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw) as Partial<TraceKeyringFile>;
  if (!parsed || parsed.schema !== TRACE_KEYRING_SCHEMA || !Array.isArray(parsed.keys)) {
    throw new TraceDecryptionError('invalid_envelope', `Corrupt trace keyring at ${filePath}`);
  }
  return {
    schema: TRACE_KEYRING_SCHEMA,
    algorithm: TRACE_ENVELOPE_ALG,
    keys: parsed.keys
  };
}

function saveKeyringFile(storeDir: string, keyring: TraceKeyringFile): void {
  fs.mkdirSync(storeDir, { recursive: true, mode: 0o700 });
  const filePath = keyringPathFor(storeDir);
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(keyring, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

function unwrapDekEntry(
  entry: WrappedTraceDekEntry,
  identity: DevicePqcIdentity,
  machineIdHash: string,
  expectedKind: TraceStoreKind
): Buffer {
  if (entry.storeKind !== expectedKind) {
    throw new TraceDecryptionError('kind_mismatch', `DEK storeKind mismatch (${entry.storeKind} != ${expectedKind}).`);
  }
  if (entry.devicePubHash !== identity.devicePubHash) {
    throw new TraceDecryptionError(
      'tampered_or_wrong_machine',
      'Trace DEK is bound to a different machine PQC identity.'
    );
  }
  let sharedSecret: Uint8Array;
  try {
    sharedSecret = ml_kem768.decapsulate(
      base64urlDecode(entry.encB64),
      base64urlDecode(identity.secretKeyB64)
    );
  } catch {
    throw new TraceDecryptionError('tampered_or_wrong_machine', 'ML-KEM-768 decapsulation failed.');
  }
  const salt = Buffer.from(base64urlDecode(entry.saltB64));
  const nonce = Buffer.from(base64urlDecode(entry.nonceB64));
  const wrapped = Buffer.from(base64urlDecode(entry.wrappedDekB64));
  const wrapKey = deriveWrapKey(sharedSecret, identity.devicePubHash, machineIdHash, salt);
  try {
    const dek = aesGcmDecrypt(wrapKey, nonce, wrapped, dekAad(machineIdHash, identity.devicePubHash, expectedKind, entry.keyId));
    if (dek.length !== DEK_BYTES) {
      dek.fill(0);
      throw new TraceDecryptionError('invalid_envelope', 'Unwrapped DEK has unexpected length.');
    }
    return dek;
  } finally {
    wrapKey.fill(0);
    if (sharedSecret instanceof Uint8Array) sharedSecret.fill(0);
  }
}

function getOrCreateActiveDek(
  storeDir: string,
  storeKind: TraceStoreKind
): { keyId: string; dek: Buffer; machineIdHash: string } {
  const identity = ensureDevicePqcIdentity();
  const machineIdHash = getHardwareMachineIdHash();
  const today = utcDayStamp();
  const filePath = keyringPathFor(storeDir);

  let keyring: TraceKeyringFile;
  try {
    keyring = loadKeyringFile(storeDir);
  } catch {
    keyring = { schema: TRACE_KEYRING_SCHEMA, algorithm: TRACE_ENVELOPE_ALG, keys: [] };
  }

  const existing = keyring.keys.find(
    (entry) =>
      entry.day === today
      && entry.storeKind === storeKind
      && entry.devicePubHash === identity.devicePubHash
  );
  if (existing) {
    const cacheKey = `${filePath}|${machineIdHash}|${identity.devicePubHash}|${storeKind}|${existing.keyId}`;
    const cached = dekCache.get(cacheKey);
    if (cached) {
      return { keyId: existing.keyId, dek: cached, machineIdHash };
    }
    try {
      const unwrapped = unwrapDekEntry(existing, identity, machineIdHash, storeKind);
      dekCache.set(cacheKey, unwrapped);
      return { keyId: existing.keyId, dek: unwrapped, machineIdHash };
    } catch {
      // Existing daily entry was wrapped under a different machineIdHash (e.g.
      // test override change); mint a fresh DEK for the current machine below.
    }
  }

  const keyId = `${today}-${randomBytes(4).toString('hex')}`;
  const dek = randomBytes(DEK_BYTES);
  const pkBytes = base64urlDecode(identity.publicKeyB64);
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(pkBytes);
  const salt = randomBytes(SALT_BYTES);
  const nonce = randomBytes(NONCE_BYTES);
  const wrapKey = deriveWrapKey(sharedSecret, identity.devicePubHash, machineIdHash, salt);
  let wrappedDek: Buffer;
  try {
    wrappedDek = aesGcmEncrypt(
      wrapKey,
      nonce,
      dek,
      dekAad(machineIdHash, identity.devicePubHash, storeKind, keyId)
    );
  } finally {
    wrapKey.fill(0);
    sharedSecret.fill(0);
  }

  const newEntry: WrappedTraceDekEntry = {
    keyId,
    day: today,
    createdAt: new Date().toISOString(),
    deviceId: identity.deviceId,
    devicePubHash: identity.devicePubHash,
    storeKind,
    encB64: base64urlEncode(cipherText),
    saltB64: base64urlEncode(salt),
    nonceB64: base64urlEncode(nonce),
    wrappedDekB64: base64urlEncode(wrappedDek)
  };
  keyring.keys.push(newEntry);
  saveKeyringFile(storeDir, keyring);

  const cacheKey = `${filePath}|${machineIdHash}|${identity.devicePubHash}|${storeKind}|${keyId}`;
  dekCache.set(cacheKey, dek);
  return { keyId, dek, machineIdHash };
}

function resolveDekById(
  storeDir: string,
  storeKind: TraceStoreKind,
  keyId: string
): { dek: Buffer; machineIdHash: string } {
  const identity = ensureDevicePqcIdentity();
  const machineIdHash = getHardwareMachineIdHash();
  const filePath = keyringPathFor(storeDir);
  const cacheKey = `${filePath}|${machineIdHash}|${identity.devicePubHash}|${storeKind}|${keyId}`;
  const cached = dekCache.get(cacheKey);
  if (cached) {
    return { dek: cached, machineIdHash };
  }

  const keyring = loadKeyringFile(storeDir);
  const entry = keyring.keys.find((k) => k.keyId === keyId && k.storeKind === storeKind);
  if (!entry) {
    throw new TraceDecryptionError('missing_key', `Trace DEK "${keyId}" not found for store "${storeKind}".`);
  }
  const unwrapped = unwrapDekEntry(entry, identity, machineIdHash, storeKind);
  dekCache.set(cacheKey, unwrapped);
  return { dek: unwrapped, machineIdHash };
}

export function isEncryptedTraceEnvelope(value: unknown): value is EncryptedTraceEnvelope {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return obj.schema === TRACE_ENVELOPE_SCHEMA
    && obj.alg === TRACE_ENVELOPE_ALG
    && typeof obj.kind === 'string'
    && typeof obj.keyId === 'string'
    && typeof obj.id === 'string'
    && typeof obj.nonceB64 === 'string'
    && typeof obj.ctB64 === 'string';
}

/** Encrypt plaintext string into a machine-bound ML-KEM-768 + AES-256-GCM envelope. */
export function encryptTraceEnvelope(options: {
  storeDir: string;
  kind: TraceStoreKind;
  id: string;
  plaintext: string;
  compress?: boolean;
}): EncryptedTraceEnvelope {
  const { storeDir, kind, id, plaintext, compress = false } = options;
  const { keyId, dek, machineIdHash } = getOrCreateActiveDek(storeDir, kind);
  const rawBytes = Buffer.from(plaintext, 'utf8');
  const payloadBytes = compress ? zlib.gzipSync(rawBytes, { level: 6 }) : rawBytes;
  const nonce = randomBytes(NONCE_BYTES);
  const ct = aesGcmEncrypt(dek, nonce, payloadBytes, frameAad(machineIdHash, kind, id));
  return {
    schema: TRACE_ENVELOPE_SCHEMA,
    alg: TRACE_ENVELOPE_ALG,
    kind,
    encoding: compress ? 'gzip' : 'utf8',
    keyId,
    id,
    nonceB64: base64urlEncode(nonce),
    ctB64: base64urlEncode(ct)
  };
}

/**
 * Decrypt a machine-bound trace envelope. Fails closed on tampered ciphertext,
 * nonce, AAD, id/kind mismatch, or wrong machine identity.
 */
export function decryptTraceEnvelope(options: {
  storeDir: string;
  envelope: unknown;
  expectedKind: TraceStoreKind;
  expectedId?: string;
}): string {
  const { storeDir, envelope, expectedKind, expectedId } = options;
  if (!isEncryptedTraceEnvelope(envelope)) {
    throw new TraceDecryptionError('invalid_envelope', 'Input is not a valid local-router-trace-envelope/v1.');
  }
  if (envelope.kind !== expectedKind) {
    throw new TraceDecryptionError('kind_mismatch', `Envelope kind "${envelope.kind}" != expected "${expectedKind}".`);
  }
  if (expectedId !== undefined && envelope.id !== expectedId) {
    throw new TraceDecryptionError('id_mismatch', `Envelope id "${envelope.id}" != expected "${expectedId}".`);
  }
  const { dek, machineIdHash } = resolveDekById(storeDir, expectedKind, envelope.keyId);
  const nonce = Buffer.from(base64urlDecode(envelope.nonceB64));
  const ct = Buffer.from(base64urlDecode(envelope.ctB64));
  const plainBytes = aesGcmDecrypt(dek, nonce, ct, frameAad(machineIdHash, expectedKind, envelope.id));
  if (envelope.encoding === 'gzip') {
    try {
      const inflated = zlib.gunzipSync(plainBytes, { maxOutputLength: MAX_DECOMPRESSED_SPILL_BYTES });
      return inflated.toString('utf8');
    } catch (err: any) {
      if (err?.code === 'ERR_BUFFER_TOO_LARGE') {
        throw new TraceDecryptionError('decompression_limit', 'Decompressed spill exceeded safety limit.');
      }
      throw new TraceDecryptionError('tampered_or_wrong_machine', 'Gzip decompression of decrypted spill failed.');
    }
  }
  return plainBytes.toString('utf8');
}

/** Remove unused historical DEKs from the store keyring while keeping today's & referenced keys. */
export function pruneTraceKeyring(storeDir: string, storeKind: TraceStoreKind, referencedKeyIds: Set<string>): void {
  try {
    const keyring = loadKeyringFile(storeDir);
    const today = utcDayStamp();
    const before = keyring.keys.length;
    keyring.keys = keyring.keys.filter(
      (entry) => entry.storeKind !== storeKind || entry.day === today || referencedKeyIds.has(entry.keyId)
    );
    if (keyring.keys.length !== before) {
      saveKeyringFile(storeDir, keyring);
    }
  } catch {
    // Best-effort keyring hygiene.
  }
}

// ---------------------------------------------------------------------------
// Scrubbing & Export Redaction
// ---------------------------------------------------------------------------

// Strip ASCII control characters (except \t, \n, \r) and Unicode bidirectional
// override characters before persisting or exporting diagnostics.
const CONTROL_AND_BIDI_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g;

/**
 * Scrub upstream PII/account identifiers (e.g. OpenRouter `"user_id":"user_..."`),
 * bearer/JWT/API-key/session fragments, and email addresses from diagnostic
 * strings prior to persistence or export.
 */
export function scrubSensitiveText(value: string, maxLength?: number): string {
  const cleaned = String(value || '')
    .replace(CONTROL_AND_BIDI_RE, '')
    // Bearer / Basic authorization tokens
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi, '$1[REDACTED]')
    .replace(/(Basic\s+)[A-Za-z0-9+/=]{6,}/gi, '$1[REDACTED]')
    // JSON / query / header user_id / account_id / org_id fields (e.g. OpenRouter user_id)
    .replace(/(["']?(?:user_id|userId|account_id|accountId|organization_id|org_id|customer_id)["']?\s*[:=]\s*["']?)([^"',}\s&]+)(["']?)/gi, '$1[REDACTED]$3')
    // Standalone provider user IDs (e.g. user_2abc123...)
    .replace(/\buser_[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_USER_ID]')
    // Known API key / token prefixes
    .replace(/\b(?:sk-or-v1-|sk-ant-api[0-9]{2}-|sk-ant-|sk-proj-|sk-unsloth-|lrk_|ghp_|github_pat_|oc_sk_|AKIA)[A-Za-z0-9._-]{8,}\b/g, '[REDACTED_KEY]')
    // JWTs
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]')
    // Generic key/secret/token/cookie/session key-value pairs
    .replace(/([A-Za-z0-9_]*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|session[_-]?id|session[_-]?token|token|secret|password|cookie|authorization)[A-Za-z0-9_]*["']?\s*[:=]\s*["']?)([^"',}\s&]+)(["']?)/gi, '$1[REDACTED]$3')
    // Email addresses
    .replace(/\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]')
    .trim();

  if (typeof maxLength === 'number' && maxLength > 0 && cleaned.length > maxLength) {
    return `${cleaned.slice(0, maxLength)}…`;
  }
  return cleaned;
}
