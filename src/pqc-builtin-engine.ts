/**
 * pqc-builtin-engine.ts — Built-in zero-dependency NIST FIPS 203 PQC secrets
 * engine (`ML-KEM-768` + `AES-256-GCM` + `SHA3-256`) shipped directly inside
 * Local Router and its desktop bundle (`local-router-server.cjs`).
 *
 * Byte-for-byte interoperable with the canonical `pqc-secrets` double-envelope
 * store format (`~/.config/pqc-secrets/`):
 *   - `machine.kek`       — 32-byte random wrapping key (mode 0600)
 *   - `private.key.enc`   — AES-256-GCM encrypted 64-byte FIPS 203 ML-KEM-768
 *                           seed (d || z), AAD = "pqc-secrets:v1:private-key"
 *   - `recipient.pub`     — 1184-byte ML-KEM-768 public key (hex; reader also
 *                           accepts Rust JSON `{ "public_key_b64": "..." }`)
 *   - `secrets.bundle.json` — double-envelope JSON:
 *       1. ML-KEM-768 encapsulates a 32-byte shared secret to `recipient.pub`
 *       2. KEK = SHA3-256(shared_secret || "pqc-secrets:v1:kek")
 *       3. AES-256-GCM(KEK, aad="pqc-secrets:v1:keywrap") wraps a fresh 32-byte DEK
 *       4. AES-256-GCM(DEK, aad="pqc-secrets:v1:data") encrypts `{"secrets":{...}}`
 *
 * Security invariants:
 *   - Zero plaintext API keys ever touch disk (no `.env`, no plaintext JSON).
 *   - Never touches passphrase-wrapped `vault.pqc`, OS keychain stores
 *     (`PQC_USE_KEYCHAIN=true`), or legacy pre-final-FIPS-203 `rust-fips203`
 *     bundles; callers delegate those to the external `pqc-secrets` CLI or
 *     isolate built-in writes to `~/.config/local-router/pqc-secrets/`.
 *   - Every write backs up the prior bundle (`0600`), writes atomically via
 *     temp file + rename, zeroizes key buffers, and verifies by decrypting
 *     and reading back from disk before reporting success (fail closed).
 */

import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { machineConfigPath } from './config-paths';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ml_kem768 } = require('@noble/post-quantum/ml-kem.js') as {
  ml_kem768: {
    keygen: (seed?: Uint8Array) => { publicKey: Uint8Array; secretKey: Uint8Array };
    encapsulate: (publicKey: Uint8Array) => { cipherText: Uint8Array; sharedSecret: Uint8Array };
    decapsulate: (cipherText: Uint8Array, secretKey: Uint8Array) => Uint8Array;
  };
};

export const BUILTIN_PQC_ENGINE_NAME = 'local-router-node-mlkem' as const;
export const BUILTIN_PQC_ALGORITHM = 'ML-KEM-768 + AES-256-GCM + SHA3-256' as const;

const KEM_SEED_LEN = 64;
const KEM_EXPANDED_LEN = 2400;
const KEM_PUBKEY_LEN = 1184;
const KEK_LEN = 32;
const DEK_LEN = 32;
const NONCE_LEN = 12;
const TAG_LEN = 16;
const MAX_BACKUPS_KEPT = 10;

const PRIVATE_KEY_AAD = Buffer.from('pqc-secrets:v1:private-key', 'utf8');
const KDF_INFO = Buffer.from('pqc-secrets:v1:kek', 'utf8');
const KEYWRAP_AAD_STR = 'pqc-secrets:v1:keywrap';
const DATA_AAD_STR = 'pqc-secrets:v1:data';
const SECRET_NAME_RE = /^[A-Z0-9_]+$/;

export type BuiltinStoreCompatibility =
  | { ok: true; mode: 'existing' | 'fresh' }
  | {
      ok: false;
      reason: 'vault_pqc' | 'keychain_opt_in' | 'missing_private_key' | 'legacy_rust_fips203' | 'corrupt_bundle';
      detail: string;
    };

export interface BuiltinKeygenResult {
  dir: string;
  pubkeyPath: string;
  publicKeySha3Hex: string;
  created: boolean;
  rotatedBackups: string[];
}

export interface BuiltinMutationResult {
  dir: string;
  bundlePath: string;
  count: number;
  added: number;
  updated: number;
  deleted: string[];
  missing: string[];
  backupPath: string | null;
}

export interface BuiltinVerifyResult {
  valid: boolean;
  dir: string;
  bundlePath: string;
  count: number;
  names: string[];
  engine?: string;
  alg?: string;
  error?: string;
}

/**
 * Isolated built-in PQC store under `~/.config/local-router/pqc-secrets`.
 * Used ONLY when the primary `~/.config/pqc-secrets` directory holds a
 * passphrase-wrapped `vault.pqc` or OS-keychain store and no external
 * `pqc-secrets` CLI is available on the host.
 */
export function getBuiltinFallbackStoreDir(): string {
  return machineConfigPath('pqc-secrets');
}

function tightenFileMode(filePath: string, mode: number): void {
  if (process.platform === 'win32') return;
  try {
    fs.chmodSync(filePath, mode);
  } catch {
    // Best-effort on filesystems without POSIX permissions.
  }
}

function ensurePrivateDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  tightenFileMode(dir, 0o700);
}

function utcBackupStamp(date = new Date()): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

function zeroize(buf: Buffer | Uint8Array | null | undefined): void {
  if (!buf) return;
  try {
    buf.fill(0);
  } catch {
    // ignore
  }
}

function sha3Hex(data: Buffer | Uint8Array): string {
  return createHash('sha3-256').update(data).digest('hex');
}

function aesGcmEncrypt(key: Buffer, nonce: Buffer, plaintext: Buffer, aad: Buffer): Buffer {
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([ct, tag]);
}

function aesGcmDecrypt(key: Buffer, nonce: Buffer, ctWithTag: Buffer, aad: Buffer): Buffer {
  if (nonce.length !== NONCE_LEN) {
    throw new Error('Invalid AES-256-GCM nonce length');
  }
  if (ctWithTag.length < TAG_LEN) {
    throw new Error('Encrypted payload truncated');
  }
  const ct = ctWithTag.subarray(0, ctWithTag.length - TAG_LEN);
  const tag = ctWithTag.subarray(ctWithTag.length - TAG_LEN);
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

function writeFileAtomicPrivate(filePath: string, content: string | Buffer): void {
  ensurePrivateDir(path.dirname(filePath));
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(tmpPath, content, { mode: 0o600 });
    tightenFileMode(tmpPath, 0o600);
    fs.renameSync(tmpPath, filePath);
    tightenFileMode(filePath, 0o600);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function writeFileExclusivePrivate(filePath: string, content: Buffer): boolean {
  ensurePrivateDir(path.dirname(filePath));
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmpPath, content, { mode: 0o600 });
  tightenFileMode(tmpPath, 0o600);
  try {
    fs.linkSync(tmpPath, filePath);
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    tightenFileMode(filePath, 0o600);
    return true;
  } catch (err: any) {
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    if (err?.code === 'EEXIST') return false;
    // Filesystems without hard-link support: fall back to atomic rename if absent.
    if (!fs.existsSync(filePath)) {
      writeFileAtomicPrivate(filePath, content);
      return true;
    }
    return false;
  }
}

export function validateSecretName(name: string): boolean {
  return typeof name === 'string' && SECRET_NAME_RE.test(name);
}

/**
 * Enforce the `pqc-secrets` input hygiene contract: refuse empty values,
 * NUL bytes, and shell-quoted values (`'...'`) that caused stray literal quote
 * storage in earlier releases.
 */
export function validateSecretValue(name: string, value: string): string | null {
  if (typeof value !== 'string' || value.length === 0) {
    return `empty value for ${name}`;
  }
  if (value.includes('\u0000')) {
    return `invalid NUL byte in value for ${name}`;
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return `refused shell-quoted value for ${name}; strip surrounding single quotes first`;
  }
  return null;
}

/**
 * Determine whether the built-in pure-Node FIPS 203 engine can safely read and
 * write `dir` directly, or whether `dir` belongs to an external identity root
 * (`vault.pqc`, OS keychain opt-in, or legacy pre-final-FIPS-203 Rust bundle).
 */
export function canBuiltinEngineHandleDir(dir: string): BuiltinStoreCompatibility {
  if (String(process.env.PQC_USE_KEYCHAIN || '').trim().toLowerCase() === 'true') {
    return {
      ok: false,
      reason: 'keychain_opt_in',
      detail: 'PQC_USE_KEYCHAIN=true selects OS keychain custody via external pqc-secrets CLI.'
    };
  }

  const vaultPath = path.join(dir, 'vault.pqc');
  if (fs.existsSync(vaultPath)) {
    return {
      ok: false,
      reason: 'vault_pqc',
      detail: 'Store uses a passphrase-wrapped vault.pqc identity root.'
    };
  }

  const bundlePath = path.join(dir, 'secrets.bundle.json');
  const privEncPath = path.join(dir, 'private.key.enc');
  const kekPath = path.join(dir, 'machine.kek');
  const pubPath = path.join(dir, 'recipient.pub');

  const hasBundle = fs.existsSync(bundlePath);
  const hasPriv = fs.existsSync(privEncPath);
  const hasKek = fs.existsSync(kekPath);
  const hasPub = fs.existsSync(pubPath);

  if (hasBundle) {
    try {
      const parsed = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.engine === 'rust-fips203') {
        return {
          ok: false,
          reason: 'legacy_rust_fips203',
          detail: 'Bundle uses legacy pre-final-FIPS-203 rust-fips203 format; migrate via external pqc-secrets.'
        };
      }
    } catch {
      return {
        ok: false,
        reason: 'corrupt_bundle',
        detail: 'Existing secrets.bundle.json could not be parsed as JSON.'
      };
    }
    if (!hasPriv || !hasKek) {
      return {
        ok: false,
        reason: 'missing_private_key',
        detail: 'Bundle exists without local file-backed private.key.enc + machine.kek (likely OS keychain custody).'
      };
    }
    return { ok: true, mode: 'existing' };
  }

  if (hasPriv && hasKek) {
    return { ok: true, mode: 'existing' };
  }
  if (hasPriv || hasPub) {
    return {
      ok: false,
      reason: 'missing_private_key',
      detail: 'Partial key material present without matching private.key.enc + machine.kek.'
    };
  }
  return { ok: true, mode: 'fresh' };
}

function getOrCreateMachineKek(dir: string): Buffer {
  const kekPath = path.join(dir, 'machine.kek');
  if (fs.existsSync(kekPath)) {
    const existing = fs.readFileSync(kekPath);
    if (existing.length !== KEK_LEN) {
      throw new Error(`Invalid machine.kek length (${existing.length}, expected ${KEK_LEN})`);
    }
    return existing;
  }
  const fresh = randomBytes(KEK_LEN);
  try {
    writeFileExclusivePrivate(kekPath, fresh);
    const loaded = fs.readFileSync(kekPath);
    if (loaded.length !== KEK_LEN) {
      throw new Error(`Invalid machine.kek length (${loaded.length}, expected ${KEK_LEN})`);
    }
    return loaded;
  } finally {
    zeroize(fresh);
  }
}

function loadRawPublicKey(dir: string): Uint8Array {
  const pubPath = path.join(dir, 'recipient.pub');
  if (!fs.existsSync(pubPath)) {
    throw new Error(`Public key not found at ${pubPath}`);
  }
  const raw = fs.readFileSync(pubPath, 'utf8').trim();
  let bytes: Buffer;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof parsed.public_key_b64 === 'string') {
      bytes = Buffer.from(parsed.public_key_b64, 'base64');
    } else {
      bytes = Buffer.from(raw, 'hex');
    }
  } catch {
    bytes = Buffer.from(raw, 'hex');
  }
  if (bytes.length !== KEM_PUBKEY_LEN) {
    throw new Error(`Invalid ML-KEM-768 public key length (${bytes.length}, expected ${KEM_PUBKEY_LEN})`);
  }
  return new Uint8Array(bytes);
}

function loadExpandedSecretKey(dir: string): { secretKey: Uint8Array; publicKey?: Uint8Array } {
  const privPath = path.join(dir, 'private.key.enc');
  const kekPath = path.join(dir, 'machine.kek');
  if (!fs.existsSync(privPath) || !fs.existsSync(kekPath)) {
    throw new Error(`Private key material not found in ${dir}`);
  }
  const kek = fs.readFileSync(kekPath);
  let rawSk: Buffer | null = null;
  try {
    if (kek.length !== KEK_LEN) {
      throw new Error(`Invalid machine.kek length (${kek.length}, expected ${KEK_LEN})`);
    }
    const payload = JSON.parse(fs.readFileSync(privPath, 'utf8'));
    if (!payload || typeof payload.nonce_b64 !== 'string' || typeof payload.ciphertext_b64 !== 'string') {
      throw new Error('Malformed private.key.enc JSON');
    }
    const nonce = Buffer.from(payload.nonce_b64, 'base64');
    const ctWithTag = Buffer.from(payload.ciphertext_b64, 'base64');
    rawSk = aesGcmDecrypt(kek, nonce, ctWithTag, PRIVATE_KEY_AAD);
    if (rawSk.length === KEM_SEED_LEN) {
      const derived = ml_kem768.keygen(new Uint8Array(rawSk));
      return { secretKey: derived.secretKey, publicKey: derived.publicKey };
    }
    if (rawSk.length === KEM_EXPANDED_LEN) {
      return { secretKey: new Uint8Array(rawSk) };
    }
    throw new Error(`Unsupported ML-KEM-768 private key length (${rawSk.length})`);
  } finally {
    zeroize(kek);
    zeroize(rawSk);
  }
}

/**
 * Ensure a FIPS 203 ML-KEM-768 keypair exists in `dir`.
 * Never overwrites an existing keypair unless `options.force === true` (which
 * backs up the prior keypair first with a UTC timestamp suffix).
 */
export function ensureBuiltinPqcKeypair(
  dir: string,
  options: { force?: boolean } = {}
): BuiltinKeygenResult {
  const compat = canBuiltinEngineHandleDir(dir);
  if (!compat.ok && !(options.force && compat.reason === 'missing_private_key')) {
    throw new Error(`Cannot initialize built-in PQC keypair in ${dir}: ${compat.detail}`);
  }
  ensurePrivateDir(dir);

  const privPath = path.join(dir, 'private.key.enc');
  const pubPath = path.join(dir, 'recipient.pub');
  const exists = fs.existsSync(privPath) && fs.existsSync(pubPath);

  if (exists && !options.force) {
    const pk = loadRawPublicKey(dir);
    return {
      dir,
      pubkeyPath: pubPath,
      publicKeySha3Hex: sha3Hex(pk),
      created: false,
      rotatedBackups: []
    };
  }

  const rotatedBackups: string[] = [];
  if (options.force) {
    const stamp = utcBackupStamp();
    for (const src of [privPath, pubPath]) {
      if (fs.existsSync(src)) {
        const dst = `${src}.rotated-${stamp}`;
        fs.renameSync(src, dst);
        tightenFileMode(dst, 0o600);
        rotatedBackups.push(dst);
      }
    }
  }

  const seed = randomBytes(KEM_SEED_LEN);
  const kek = getOrCreateMachineKek(dir);
  let keypair: { publicKey: Uint8Array; secretKey: Uint8Array } | null = null;
  try {
    keypair = ml_kem768.keygen(new Uint8Array(seed));
    const nonce = randomBytes(NONCE_LEN);
    const ctWithTag = aesGcmEncrypt(kek, nonce, seed, PRIVATE_KEY_AAD);
    const privPayload = JSON.stringify(
      {
        version: 1,
        alg: 'AES-256-GCM',
        aad: PRIVATE_KEY_AAD.toString('utf8'),
        nonce_b64: nonce.toString('base64'),
        ciphertext_b64: ctWithTag.toString('base64')
      },
      null,
      2
    );

    writeFileAtomicPrivate(privPath, `${privPayload}\n`);
    writeFileAtomicPrivate(pubPath, Buffer.from(keypair.publicKey).toString('hex'));

    return {
      dir,
      pubkeyPath: pubPath,
      publicKeySha3Hex: sha3Hex(keypair.publicKey),
      created: true,
      rotatedBackups
    };
  } finally {
    zeroize(seed);
    zeroize(kek);
    zeroize(keypair?.secretKey);
  }
}

function decryptBundleObject(bundle: any, secretKey: Uint8Array): Record<string, string> {
  if (!bundle || typeof bundle !== 'object') {
    throw new Error('Bundle is not a JSON object');
  }
  if (bundle.engine === 'rust-fips203') {
    throw new Error('Legacy rust-fips203 bundle must be migrated with external pqc-secrets');
  }

  const kem = bundle.kem;
  if (!kem || typeof kem !== 'object') {
    throw new Error('Bundle missing kem section');
  }
  const kemCt = typeof kem.ciphertext_b64 === 'string'
    ? Buffer.from(kem.ciphertext_b64, 'base64')
    : typeof kem.ciphertext === 'string'
      ? Buffer.from(kem.ciphertext, 'hex')
      : null;
  if (!kemCt || kemCt.length === 0) {
    throw new Error('Bundle missing KEM ciphertext');
  }

  const sharedSecret = ml_kem768.decapsulate(new Uint8Array(kemCt), secretKey);
  let dataKey: Buffer | null = null;
  let wrapKek: Buffer | null = null;
  try {
    if (bundle.keywrap && typeof bundle.keywrap === 'object') {
      const kw = bundle.keywrap;
      const kwCt = Buffer.from(String(kw.ciphertext_b64 || ''), 'base64');
      const kwNonce = Buffer.from(String(kw.nonce_b64 || ''), 'base64');
      const kwAad = Buffer.from(typeof kw.aad === 'string' ? kw.aad : KEYWRAP_AAD_STR, 'utf8');
      wrapKek = kw.kdf === 'SHA3-256'
        ? createHash('sha3-256').update(Buffer.concat([Buffer.from(sharedSecret), KDF_INFO])).digest()
        : Buffer.from(sharedSecret);
      dataKey = aesGcmDecrypt(wrapKek, kwNonce, kwCt, kwAad);
    } else {
      dataKey = Buffer.from(sharedSecret);
    }

    const dataSec = bundle.data;
    if (!dataSec || typeof dataSec !== 'object') {
      throw new Error('Bundle missing data section');
    }
    const dataNonce = typeof dataSec.nonce_b64 === 'string'
      ? Buffer.from(dataSec.nonce_b64, 'base64')
      : Buffer.from(String(dataSec.nonce || ''), 'hex');
    const dataCt = typeof dataSec.ciphertext_b64 === 'string'
      ? Buffer.from(dataSec.ciphertext_b64, 'base64')
      : Buffer.from(String(dataSec.ciphertext || ''), 'hex');
    const dataAad = Buffer.from(typeof dataSec.aad === 'string' ? dataSec.aad : '', 'utf8');

    const plaintext = aesGcmDecrypt(dataKey, dataNonce, dataCt, dataAad).toString('utf8');
    const parsed = JSON.parse(plaintext);
    const rawEntries =
      parsed && typeof parsed === 'object' && parsed.secrets && typeof parsed.secrets === 'object' && !Array.isArray(parsed.secrets)
        ? parsed.secrets
        : parsed;
    if (!rawEntries || typeof rawEntries !== 'object' || Array.isArray(rawEntries)) {
      throw new Error('Bundle payload is not a name/value mapping');
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawEntries)) {
      out[String(k)] = String(v);
    }
    return out;
  } finally {
    zeroize(sharedSecret);
    zeroize(wrapKek);
    zeroize(dataKey);
  }
}

/** Decrypt and return all `NAME -> VALUE` entries from `dir/secrets.bundle.json`. */
export function readBuiltinPqcEntries(dir: string): Record<string, string> {
  const compat = canBuiltinEngineHandleDir(dir);
  if (!compat.ok) {
    throw new Error(compat.detail);
  }
  const bundlePath = path.join(dir, 'secrets.bundle.json');
  if (!fs.existsSync(bundlePath)) {
    throw new Error(`No secrets bundle at ${bundlePath}`);
  }
  const bundle = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
  const { secretKey } = loadExpandedSecretKey(dir);
  try {
    return decryptBundleObject(bundle, secretKey);
  } finally {
    zeroize(secretKey);
  }
}

/** Return sorted secret names only (never values) from `dir/secrets.bundle.json`. */
export function listBuiltinPqcNames(dir: string): string[] {
  const entries = readBuiltinPqcEntries(dir);
  return Object.keys(entries).sort();
}

/** Decrypt and verify bundle integrity; returns names only (never values). */
export function verifyBuiltinPqcBundle(dir: string): BuiltinVerifyResult {
  const bundlePath = path.join(dir, 'secrets.bundle.json');
  if (!fs.existsSync(bundlePath)) {
    return {
      valid: false,
      dir,
      bundlePath,
      count: 0,
      names: [],
      error: `No secrets bundle at ${bundlePath}`
    };
  }
  try {
    const rawBundle = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
    const entries = readBuiltinPqcEntries(dir);
    const names = Object.keys(entries).sort();
    return {
      valid: true,
      dir,
      bundlePath,
      count: names.length,
      names,
      engine: typeof rawBundle?.engine === 'string' ? rawBundle.engine : undefined,
      alg: typeof rawBundle?.alg === 'string' ? rawBundle.alg : undefined
    };
  } catch (err: any) {
    return {
      valid: false,
      dir,
      bundlePath,
      count: 0,
      names: [],
      error: String(err?.message || err)
    };
  }
}

function backupBundleAndPrune(dir: string): string | null {
  const bundlePath = path.join(dir, 'secrets.bundle.json');
  if (!fs.existsSync(bundlePath)) return null;
  const backupPath = path.join(dir, `secrets.bundle.json.bak.${utcBackupStamp()}`);
  fs.copyFileSync(bundlePath, backupPath);
  tightenFileMode(backupPath, 0o600);

  // Prune oldest rolling backups beyond MAX_BACKUPS_KEPT so repeated saves stay bounded.
  try {
    const backups = fs.readdirSync(dir)
      .filter((name) => name.startsWith('secrets.bundle.json.bak.'))
      .sort();
    if (backups.length > MAX_BACKUPS_KEPT) {
      for (const stale of backups.slice(0, backups.length - MAX_BACKUPS_KEPT)) {
        try {
          fs.unlinkSync(path.join(dir, stale));
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
  return backupPath;
}

function canonicalSortedSecretsJson(entries: Record<string, string>): string {
  const sorted: Record<string, string> = {};
  for (const key of Object.keys(entries).sort()) {
    sorted[key] = entries[key];
  }
  return JSON.stringify({ secrets: sorted });
}

function writeAndVerifyEntries(dir: string, entries: Record<string, string>): { bundlePath: string; backupPath: string | null } {
  ensureBuiltinPqcKeypair(dir);
  const pk = loadRawPublicKey(dir);

  const dataKey = randomBytes(DEK_LEN);
  const dataNonce = randomBytes(NONCE_LEN);
  const keywrapNonce = randomBytes(NONCE_LEN);
  let sharedSecret: Uint8Array | null = null;
  let wrapKek: Buffer | null = null;

  try {
    const payloadPlain = Buffer.from(canonicalSortedSecretsJson(entries), 'utf8');
    const dataCt = aesGcmEncrypt(dataKey, dataNonce, payloadPlain, Buffer.from(DATA_AAD_STR, 'utf8'));

    const encap = ml_kem768.encapsulate(pk);
    sharedSecret = encap.sharedSecret;
    wrapKek = createHash('sha3-256')
      .update(Buffer.concat([Buffer.from(sharedSecret), KDF_INFO]))
      .digest();
    const kwCt = aesGcmEncrypt(wrapKek, keywrapNonce, dataKey, Buffer.from(KEYWRAP_AAD_STR, 'utf8'));

    const bundle = {
      version: 1,
      alg: 'ML-KEM-768',
      engine: BUILTIN_PQC_ENGINE_NAME,
      created_utc: new Date().toISOString(),
      recipient: {
        public_key_sha3_256: sha3Hex(pk)
      },
      kem: {
        ciphertext_b64: Buffer.from(encap.cipherText).toString('base64')
      },
      keywrap: {
        kdf: 'SHA3-256',
        aad: KEYWRAP_AAD_STR,
        nonce_b64: keywrapNonce.toString('base64'),
        ciphertext_b64: kwCt.toString('base64')
      },
      data: {
        aad: DATA_AAD_STR,
        nonce_b64: dataNonce.toString('base64'),
        ciphertext_b64: dataCt.toString('base64')
      }
    };

    const bundlePath = path.join(dir, 'secrets.bundle.json');
    const backupPath = backupBundleAndPrune(dir);
    writeFileAtomicPrivate(bundlePath, `${JSON.stringify(bundle, null, 2)}\n`);

    // Fail-closed read-back verification: decrypt the just-written file from
    // disk and confirm every key name and exact value round-tripped intact.
    const verified = readBuiltinPqcEntries(dir);
    const expectedKeys = Object.keys(entries).sort();
    const actualKeys = Object.keys(verified).sort();
    if (
      expectedKeys.length !== actualKeys.length ||
      expectedKeys.some((k, idx) => k !== actualKeys[idx] || verified[k] !== entries[k])
    ) {
      if (backupPath && fs.existsSync(backupPath)) {
        fs.copyFileSync(backupPath, bundlePath);
        tightenFileMode(bundlePath, 0o600);
      }
      throw new Error('PQC bundle read-back verification failed; restored previous bundle.');
    }

    return { bundlePath, backupPath };
  } finally {
    zeroize(dataKey);
    zeroize(sharedSecret);
    zeroize(wrapKek);
  }
}

/**
 * Upsert one or more secrets (and optionally delete stale names) in `dir`,
 * preserving every unrelated secret in the bundle untouched.
 */
export function setBuiltinPqcEntries(
  dir: string,
  updates: Record<string, string>,
  options: { deleteNames?: string[] } = {}
): BuiltinMutationResult {
  const compat = canBuiltinEngineHandleDir(dir);
  if (!compat.ok) {
    throw new Error(compat.detail);
  }

  for (const [name, value] of Object.entries(updates)) {
    if (!validateSecretName(name)) {
      throw new Error(`Invalid secret name "${name}" (must match ^[A-Z0-9_]+$)`);
    }
    const err = validateSecretValue(name, value);
    if (err) throw new Error(err);
  }

  const bundlePath = path.join(dir, 'secrets.bundle.json');
  const existing = fs.existsSync(bundlePath) ? readBuiltinPqcEntries(dir) : {};
  const merged: Record<string, string> = { ...existing };

  let added = 0;
  let updated = 0;
  for (const [name, value] of Object.entries(updates)) {
    if (Object.prototype.hasOwnProperty.call(existing, name)) {
      updated += 1;
    } else {
      added += 1;
    }
    merged[name] = value;
  }

  const deleted: string[] = [];
  const missing: string[] = [];
  for (const name of options.deleteNames || []) {
    if (!validateSecretName(name)) continue;
    if (Object.prototype.hasOwnProperty.call(updates, name)) continue;
    if (Object.prototype.hasOwnProperty.call(merged, name)) {
      delete merged[name];
      deleted.push(name);
    } else {
      missing.push(name);
    }
  }

  const { backupPath } = writeAndVerifyEntries(dir, merged);
  return {
    dir,
    bundlePath,
    count: Object.keys(merged).length,
    added,
    updated,
    deleted,
    missing,
    backupPath
  };
}

/** Delete one or more secrets from `dir`, preserving all other entries. */
export function deleteBuiltinPqcEntries(dir: string, names: string[]): BuiltinMutationResult {
  const compat = canBuiltinEngineHandleDir(dir);
  if (!compat.ok) {
    throw new Error(compat.detail);
  }
  const bundlePath = path.join(dir, 'secrets.bundle.json');
  if (!fs.existsSync(bundlePath)) {
    return {
      dir,
      bundlePath,
      count: 0,
      added: 0,
      updated: 0,
      deleted: [],
      missing: [...names],
      backupPath: null
    };
  }

  const existing = readBuiltinPqcEntries(dir);
  const merged: Record<string, string> = { ...existing };
  const deleted: string[] = [];
  const missing: string[] = [];
  for (const name of names) {
    if (!validateSecretName(name)) {
      throw new Error(`Invalid secret name "${name}" (must match ^[A-Z0-9_]+$)`);
    }
    if (Object.prototype.hasOwnProperty.call(merged, name)) {
      delete merged[name];
      deleted.push(name);
    } else {
      missing.push(name);
    }
  }

  if (deleted.length === 0) {
    return {
      dir,
      bundlePath,
      count: Object.keys(merged).length,
      added: 0,
      updated: 0,
      deleted,
      missing,
      backupPath: null
    };
  }

  const { backupPath } = writeAndVerifyEntries(dir, merged);
  return {
    dir,
    bundlePath,
    count: Object.keys(merged).length,
    added: 0,
    updated: 0,
    deleted,
    missing,
    backupPath
  };
}
