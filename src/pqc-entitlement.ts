/**
 * pqc-entitlement.ts — Post-Quantum application identity binding & ML-DSA-65
 * entitlement lease verification for running Local Router instances.
 *
 * Mirrors local-router-dot-com/lib/pqc.js byte-for-byte:
 *   - Identity anchor: federated OAuth account (Google / Apple / Microsoft)
 *     paired via short-lived single-use pairing code — zero passwords managed.
 *   - Binding hash (FIPS 202 SHA3-256):
 *       emailHash      = hex(SHA3-256("lr-email-v1:" + normalizeEmail(email)))
 *       devicePubHash  = hex(SHA3-256("lr-mlkem-pub-v1:" || mlKem768PubBytes))
 *       pqcBindingHash = "pqc3:" + hex(SHA3-256(
 *         "lr-app-bind-v1|" + accountId + "|" + emailHash + "|" +
 *         provider + "|" + deviceId + "|" + devicePubHash
 *       ))
 *   - Lease signature (FIPS 204 ML-DSA-65):
 *       signed over "local-router-lease-v1\n" + canonicalSortedJson(lease).
 *   - Renew token custody (FIPS 203 ML-KEM-768 + AES-256-GCM):
 *       stored ONLY in ML-KEM-768-wrapped form at rest and decapsulated in
 *       memory solely when renewing the lease.
 */

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createDecipheriv, createHash, randomBytes, timingSafeEqual as nodeTimingSafeEqual } from 'node:crypto';
import { homeIsOverridden, machineConfigDir, machineConfigPath } from './config-paths';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ml_kem768 } = require('@noble/post-quantum/ml-kem.js') as {
  ml_kem768: {
    keygen: () => { publicKey: Uint8Array; secretKey: Uint8Array };
    decapsulate: (cipherText: Uint8Array, secretKey: Uint8Array) => Uint8Array;
  };
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ml_dsa65 } = require('@noble/post-quantum/ml-dsa.js') as {
  ml_dsa65: {
    verify: (sig: Uint8Array, msg: Uint8Array, publicKey: Uint8Array) => boolean;
  };
};

export const DEFAULT_CONTROL_PLANE_URL = 'https://local-router.com';
export const ML_KEM_PUBLIC_KEY_BYTES = 1184;
export const ML_DSA_PUBLIC_KEY_BYTES = 1952;
export const ML_DSA_SIGNATURE_BYTES = 3309;
const LEASE_DOMAIN_PREFIX = 'local-router-lease-v1\n';
const ML_KEM_Q = 3329;

export interface LeaseEntitlements {
  cloudSync: boolean;
  remoteBridge: boolean;
  maxDevices: number;
  maxBlobs: number;
  maxBlobBytes: number;
  maxTeams?: number;
  maxSubKeysPerTeam?: number;
}

export interface ScopedInferenceKeyEntry {
  scope: 'team' | 'subkey';
  keyHash: string;
  keyPrefix: string;
  teamId: string;
  teamName: string;
  teamSlug: string;
  parentKeyPrefix: string;
  keyId?: string;
  label?: string;
  roleTag?: string;
  expiresAt?: string;
}

export interface AppEntitlementLease {
  schema: number;
  issuer: string;
  keyId: string;
  accountId: string;
  provider: string;
  emailHash: string;
  deviceId: string;
  devicePubHash: string;
  pqcBindingHash: string;
  appId?: string;
  machineIdHash?: string;
  appMachineHash?: string;
  accountInferenceKeyHash?: string;
  scopedInferenceKeys?: ScopedInferenceKeyEntry[];
  tier: string;
  tierExpiresAt: string | null;
  entitlements: LeaseEntitlements;
  issuedAt: string;
  expiresAt: string;
}

export interface WrappedSecretPayload {
  encapsulationB64: string;
  wrappedB64: string;
  nonceB64: string;
}

export interface PersistedAccountLease {
  schema: 1;
  controlPlaneUrl: string;
  deviceId: string;
  email: string;
  provider: string;
  algorithm: 'ML-DSA-65';
  lease: AppEntitlementLease;
  signatureB64: string;
  signingPublicKeyB64: string;
  signingKeyFingerprint: string;
  wrappedAccessSecret?: WrappedSecretPayload | null;
  inferenceEndpoint?: string | null;
  tunnelHostname?: string | null;
  pairedAt: string;
  updatedAt: string;
}

export interface DevicePqcIdentity {
  schema: 1;
  deviceId: string;
  algorithm: 'ML-KEM-768';
  publicKeyB64: string;
  secretKeyB64: string;
  devicePubHash: string;
  bridgeKeyEpoch?: number;
  createdAt: string;
}

export interface MachineBridgeKeyResult {
  accessKey: string;
  deviceId: string;
  devicePubHash: string;
  epoch: number;
  fingerprint: string;
}

export interface LeaseVerificationResult {
  valid: boolean;
  reason?: string;
  lease?: AppEntitlementLease;
}

export interface AccountLeaseStatus {
  paired: boolean;
  valid: boolean;
  reason: string | null;
  requireLease: boolean;
  remoteBridgeEntitled: boolean;
  deviceId: string | null;
  devicePubHash: string | null;
  machineIdHash: string;
  appMachineHash: string | null;
  hostPlatform: 'macos' | 'windows' | 'linux';
  runtimeEnvironment: string;
  sharedHostIdentity: boolean;
  accountInferenceKeyHash: string | null;
  scopedInferenceKeys: ScopedInferenceKeyEntry[];
  pqcBindingHash: string | null;
  email: string | null;
  provider: string | null;
  tier: string;
  tierExpiresAt: string | null;
  leaseExpiresAt: string | null;
  entitlements: LeaseEntitlements | null;
  signingKeyFingerprint: string | null;
  inferenceEndpoint: string | null;
  tunnelHostname: string | null;
  controlPlaneUrl: string;
}

export function base64urlEncode(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

export function base64urlDecode(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(String(text || ''), 'base64url'));
}

function sha3Hex(data: Buffer | Uint8Array | string): string {
  return createHash('sha3-256').update(data).digest('hex');
}

function safeStrEqual(a: string, b: string): boolean {
  const ab = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ab.length !== bb.length) return false;
  return nodeTimingSafeEqual(ab, bb);
}

/** Alias-proof email normalization matching local-router-dot-com/lib/identity.js. */
export function normalizeEmail(email: unknown): string | null {
  const trimmed = String(email ?? '').trim().toLowerCase();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const at = trimmed.lastIndexOf('@');
  if (at <= 0 || at === trimmed.length - 1) return null;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (!local || !domain || !domain.includes('.')) return null;

  const plus = local.indexOf('+');
  const bareLocal = plus >= 0 ? local.slice(0, plus) : local;
  if (!bareLocal) return null;

  const bareDomain = domain === 'googlemail.com' ? 'gmail.com' : domain;
  const finalLocal = bareDomain === 'gmail.com' ? bareLocal.replace(/\./g, '') : bareLocal;
  if (!finalLocal) return null;

  return `${finalLocal}@${bareDomain}`;
}

/** Structural FIPS 203 check for a canonical 1184-byte ML-KEM-768 public key. */
export function isValidMlKemPublicKeyB64(keyB64: string): boolean {
  try {
    const pk = base64urlDecode(keyB64);
    if (pk.length !== ML_KEM_PUBLIC_KEY_BYTES) return false;
    let nonZero = 0;
    for (let i = 0; i < 1152; i += 3) {
      const b0 = pk[i], b1 = pk[i + 1], b2 = pk[i + 2];
      nonZero |= b0 | b1 | b2;
      const c0 = b0 | ((b1 & 0x0f) << 8);
      const c1 = (b1 >> 4) | (b2 << 4);
      if (c0 >= ML_KEM_Q || c1 >= ML_KEM_Q) return false;
    }
    return nonZero !== 0;
  } catch {
    return false;
  }
}

export function computeEmailHash(email: unknown): string | null {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  return sha3Hex(Buffer.from(`lr-email-v1:${normalized}`, 'utf8'));
}

export function computeDevicePubHash(mlKemPublicKeyB64: string): string | null {
  if (!isValidMlKemPublicKeyB64(mlKemPublicKeyB64)) return null;
  const pk = base64urlDecode(mlKemPublicKeyB64);
  return sha3Hex(Buffer.concat([Buffer.from('lr-mlkem-pub-v1:', 'utf8'), Buffer.from(pk)]));
}

const SHA3_HEX_RE = /^[0-9a-f]{64}$/;
let cachedHardwareMachineHash: string | null = null;
let cachedWslHostGuidActive: boolean | null = null;
let cachedResolvedIdentityDir: { cacheTag: string; dir: string; sharedHostIdentity: boolean } | null = null;

export function resetMachineIdentityCachesForTests(): void {
  cachedHardwareMachineHash = null;
  cachedWslHostGuidActive = null;
  cachedResolvedIdentityDir = null;
  invalidateAccountLeaseCache();
}

export function isHostInteropDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = String(env.LOCAL_ROUTER_HOST_INTEROP || '').trim().toLowerCase();
  return raw === '0' || raw === 'false' || raw === 'no' || raw === 'off';
}

/**
 * Pure WSL detector supporting interactive shells (`WSL_DISTRO_NAME`/`WSL_INTEROP`)
 * as well as non-interactive SSH/systemd sessions where those env vars are unset
 * (`/proc/version` or `/proc/sys/kernel/osrelease` contains `microsoft` / `WSL`).
 */
export function detectWslFromSignals(signals: {
  platform: string;
  env?: NodeJS.ProcessEnv;
  procVersion?: string;
  osRelease?: string;
}): boolean {
  if (signals.platform !== 'linux') return false;
  const env = signals.env || {};
  if (String(env.WSL_DISTRO_NAME || '').trim() || String(env.WSL_INTEROP || '').trim()) {
    return true;
  }
  const combined = `${signals.procVersion || ''}\n${signals.osRelease || ''}`;
  return /microsoft|wsl/i.test(combined);
}

export function isRunningInWsl(): boolean {
  if (process.platform !== 'linux') return false;
  let procVersion = '';
  let osRelease = '';
  try { procVersion = fs.readFileSync('/proc/version', 'utf8'); } catch { /* ignore */ }
  try { osRelease = fs.readFileSync('/proc/sys/kernel/osrelease', 'utf8'); } catch { /* ignore */ }
  return detectWslFromSignals({ platform: process.platform, env: process.env, procVersion, osRelease });
}

/** Parse Windows `reg query HKLM\SOFTWARE\Microsoft\Cryptography /v MachineGuid` output. */
export function parseWindowsMachineGuid(regOutput: string): string | null {
  const m = String(regOutput || '').match(/MachineGuid\s+REG_SZ\s+([^\r\n]+)/i);
  if (!m || !m[1]) return null;
  const guid = m[1].trim();
  return guid.length >= 16 ? guid : null;
}

/**
 * Convert a Windows user-profile path (e.g. `C:\Users\alice`) to a WSL DrvFs
 * mount path (e.g. `/mnt/c/Users/alice`). Fails closed on traversal or invalid paths.
 */
export function windowsPathToWslMountPath(winPath: string, mountRoot = '/mnt'): string | null {
  const trimmed = String(winPath || '').trim().replace(/^["']|["']$/g, '');
  const match = trimmed.match(/^([A-Za-z]):[\\/](.*)$/);
  if (!match) return null;
  const drive = match[1].toLowerCase();
  const restSegments = match[2]
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg.length > 0);
  if (restSegments.some((seg) => seg === '.' || seg === '..' || seg.includes('\0'))) {
    return null;
  }
  return path.posix.join(mountRoot.replace(/\/+$/, '') || '/mnt', drive, ...restSegments);
}

function findWslWindowsExe(exeName: string): string | null {
  const direct = `/mnt/c/Windows/System32/${exeName}`;
  if (fs.existsSync(direct)) return direct;
  try {
    for (const entry of fs.readdirSync('/mnt')) {
      if (!/^[a-z]$/i.test(entry) || entry.toLowerCase() === 'c') continue;
      const candidate = `/mnt/${entry}/Windows/System32/${exeName}`;
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch { /* ignore */ }
  return exeName;
}

function readWindowsHostMachineGuidFromWsl(): string | null {
  if (!isRunningInWsl() || isHostInteropDisabled()) return null;
  const regBin = findWslWindowsExe('reg.exe');
  if (!regBin) return null;
  try {
    const r = spawnSync(regBin, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], {
      encoding: 'utf8',
      timeout: 2500
    });
    if (r.status === 0) {
      return parseWindowsMachineGuid(String(r.stdout || ''));
    }
  } catch { /* interop disabled or reg.exe blocked */ }
  return null;
}

function resolveWindowsHostLocalRouterDirFromWsl(): string | null {
  if (!isRunningInWsl() || isHostInteropDisabled()) return null;
  const cmdBin = findWslWindowsExe('cmd.exe');
  if (!cmdBin) return null;
  try {
    const r = spawnSync(cmdBin, ['/c', 'echo', '%USERPROFILE%'], {
      encoding: 'utf8',
      timeout: 2500
    });
    if (r.status !== 0) return null;
    const rawLine = String(r.stdout || '').split(/\r?\n/).map((l) => l.trim()).find((l) => /^[A-Za-z]:[\\/]/.test(l));
    if (!rawLine || rawLine.includes('%USERPROFILE%')) return null;
    const wslWinHome = windowsPathToWslMountPath(rawLine);
    if (!wslWinHome || !fs.existsSync(wslWinHome)) return null;
    return path.posix.join(wslWinHome, '.config', 'local-router');
  } catch {
    return null;
  }
}

/**
 * Pure policy deciding whether WSL should use the shared Windows host config dir
 * for `device-pqc-identity.json` and `account-lease.json` so Desktop App,
 * PowerShell, CMD, Git Bash, and all WSL distros share ONE machine slot.
 */
export function selectAccountIdentityDir(input: {
  localDir: string;
  pinnedConfigDir?: string;
  homeOverridden?: boolean;
  isWsl: boolean;
  hostInteropDisabled?: boolean;
  windowsHostDir?: string | null;
  hostHasIdentityOrLease?: boolean;
  localHasLease?: boolean;
}): { dir: string; sharedHostIdentity: boolean } {
  if (input.pinnedConfigDir) {
    return { dir: input.pinnedConfigDir, sharedHostIdentity: false };
  }
  if (input.homeOverridden || !input.isWsl || input.hostInteropDisabled || !input.windowsHostDir) {
    return { dir: input.localDir, sharedHostIdentity: false };
  }
  if (input.hostHasIdentityOrLease || !input.localHasLease) {
    return { dir: input.windowsHostDir, sharedHostIdentity: true };
  }
  return { dir: input.localDir, sharedHostIdentity: false };
}

export function resolveAccountIdentityDir(): { dir: string; sharedHostIdentity: boolean } {
  const pinned = String(process.env.LOCAL_ROUTER_CONFIG_DIR || '').trim();
  const localDir = machineConfigDir();
  const overridden = homeIsOverridden();
  const interopDisabled = isHostInteropDisabled();
  const cacheTag = `${pinned}|${localDir}|${overridden ? 1 : 0}|${interopDisabled ? 1 : 0}`;
  if (cachedResolvedIdentityDir && cachedResolvedIdentityDir.cacheTag === cacheTag) {
    return {
      dir: cachedResolvedIdentityDir.dir,
      sharedHostIdentity: cachedResolvedIdentityDir.sharedHostIdentity
    };
  }
  const wsl = !pinned && !overridden && !interopDisabled && isRunningInWsl();
  const winHostDir = wsl ? resolveWindowsHostLocalRouterDirFromWsl() : null;
  const hostHasIdentityOrLease = Boolean(
    winHostDir && (
      fs.existsSync(path.join(winHostDir, 'account-lease.json'))
      || fs.existsSync(path.join(winHostDir, 'device-pqc-identity.json'))
    )
  );
  const localHasLease = fs.existsSync(path.join(localDir, 'account-lease.json'));
  const resolved = selectAccountIdentityDir({
    localDir,
    pinnedConfigDir: pinned ? path.resolve(pinned) : undefined,
    homeOverridden: overridden,
    isWsl: wsl,
    hostInteropDisabled: interopDisabled,
    windowsHostDir: winHostDir,
    hostHasIdentityOrLease,
    localHasLease
  });
  cachedResolvedIdentityDir = { cacheTag, ...resolved };
  return resolved;
}

/**
 * Compute the canonical one-way SHA3-256 hardware machine hash from a raw OS
 * hardware UUID (exported for deterministic cross-environment verification).
 */
export function hashHardwareMachineId(rawId: string): string {
  return sha3Hex(Buffer.from(`lr-hw-machine-v1|${String(rawId || '').trim().toLowerCase()}`, 'utf8'));
}

function readRawHardwareMachineId(): string | null {
  try {
    if (process.platform === 'darwin') {
      const ioregBin = fs.existsSync('/usr/sbin/ioreg') ? '/usr/sbin/ioreg' : 'ioreg';
      const r = spawnSync(ioregBin, ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8', timeout: 1500 });
      if (r.status === 0) {
        const m = String(r.stdout || '').match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/);
        if (m && m[1]) return m[1].trim();
      }
    } else if (process.platform === 'win32') {
      const sysRoot = process.env.SystemRoot || 'C:\\Windows';
      const regBin = fs.existsSync(path.join(sysRoot, 'System32', 'reg.exe'))
        ? path.join(sysRoot, 'System32', 'reg.exe')
        : 'reg';
      const r = spawnSync(regBin, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], {
        encoding: 'utf8',
        timeout: 1500,
        windowsHide: true
      });
      if (r.status === 0) {
        const guid = parseWindowsMachineGuid(String(r.stdout || ''));
        if (guid) return guid;
      }
    } else {
      if (isRunningInWsl() && !isHostInteropDisabled()) {
        const winGuid = readWindowsHostMachineGuidFromWsl();
        if (winGuid) {
          cachedWslHostGuidActive = true;
          return winGuid;
        }
        cachedWslHostGuidActive = false;
      }
      for (const p of ['/etc/machine-id', '/var/lib/dbus/machine-id', '/sys/class/dmi/id/product_uuid']) {
        try {
          if (fs.existsSync(p)) {
            const val = fs.readFileSync(p, 'utf8').trim();
            if (val.length >= 16) return val;
          }
        } catch { /* permission denied on product_uuid in non-root Linux is normal */ }
      }
    }
  } catch {
    // Sandboxed environment fallback handled below
  }
  return null;
}

/**
 * Deterministic one-way SHA3-256 hash of this physical machine's OS hardware ID.
 * On WSL, queries the physical Windows host's MachineGuid so Desktop App,
 * PowerShell, CMD, Git Bash, and WSL all hash identically to one physical PC.
 * Raw hardware UUIDs are NEVER persisted to disk or sent to the control plane.
 */
export function getHardwareMachineIdHash(): string {
  const override = String(process.env.LOCAL_ROUTER_MACHINE_ID_OVERRIDE || '').trim().toLowerCase();
  if (override) {
    return SHA3_HEX_RE.test(override)
      ? override
      : hashHardwareMachineId(override);
  }
  if (cachedHardwareMachineHash) return cachedHardwareMachineHash;
  const raw = readRawHardwareMachineId();
  cachedHardwareMachineHash = raw
    ? hashHardwareMachineId(raw)
    : sha3Hex(Buffer.from(`lr-hw-fallback-v1|${os.hostname().toLowerCase()}|${process.platform}|${process.arch}`, 'utf8'));
  return cachedHardwareMachineHash;
}

export function detectRuntimeEnvironmentFromSignals(signals: {
  platform: string;
  env?: NodeJS.ProcessEnv;
  isWsl?: boolean;
}): { hostPlatform: 'macos' | 'windows' | 'linux'; runtimeEnvironment: string; defaultClientKind: 'desktop' | 'cli' } {
  const env = signals.env || {};
  const isBundledDesktop = Boolean(String(env.LOCAL_ROUTER_BUNDLED_VERSION || '').trim());
  const defaultClientKind: 'desktop' | 'cli' = isBundledDesktop ? 'desktop' : 'cli';

  if (signals.platform === 'darwin') {
    return { hostPlatform: 'macos', runtimeEnvironment: isBundledDesktop ? 'macos-desktop' : 'macos-cli', defaultClientKind };
  }
  if (signals.platform === 'win32') {
    if (isBundledDesktop) {
      return { hostPlatform: 'windows', runtimeEnvironment: 'windows-desktop', defaultClientKind };
    }
    if (String(env.MSYSTEM || '').trim()) {
      return { hostPlatform: 'windows', runtimeEnvironment: 'windows-gitbash', defaultClientKind };
    }
    if (String(env.PSModulePath || '').trim() && !String(env.PROMPT || '').trim()) {
      return { hostPlatform: 'windows', runtimeEnvironment: 'windows-powershell', defaultClientKind };
    }
    if (String(env.ComSpec || '').toLowerCase().endsWith('cmd.exe') && String(env.PROMPT || '').trim()) {
      return { hostPlatform: 'windows', runtimeEnvironment: 'windows-cmd', defaultClientKind };
    }
    return { hostPlatform: 'windows', runtimeEnvironment: 'windows-cli', defaultClientKind };
  }
  if (signals.isWsl) {
    return { hostPlatform: 'windows', runtimeEnvironment: 'wsl', defaultClientKind: 'cli' };
  }
  return { hostPlatform: 'linux', runtimeEnvironment: isBundledDesktop ? 'linux-desktop' : 'linux-cli', defaultClientKind };
}

export function getRuntimeEnvironmentInfo(): {
  hostPlatform: 'macos' | 'windows' | 'linux';
  runtimeEnvironment: string;
  defaultClientKind: 'desktop' | 'cli';
  sharedHostIdentity: boolean;
} {
  const wsl = isRunningInWsl();
  const base = detectRuntimeEnvironmentFromSignals({
    platform: process.platform,
    env: process.env,
    isWsl: wsl && !isHostInteropDisabled()
  });
  // If WSL could not read Windows host MachineGuid and interop isn't active, report linux cleanly.
  const hostPlatform = (wsl && cachedWslHostGuidActive === false) ? 'linux' : base.hostPlatform;
  const { sharedHostIdentity } = resolveAccountIdentityDir();
  return { ...base, hostPlatform, sharedHostIdentity };
}

/**
 * Per-application, per-machine PQC hash mirroring local-router-dot-com/lib/pqc.js.
 * Ties (appId, machineIdHash, devicePubHash) so each app installation hashes
 * deterministically to its machine for free-tier anti-abuse & paid tracking.
 */
export function computeAppMachineHash(parts: {
  appId?: string;
  machineIdHash: string;
  devicePubHash: string;
}): string {
  const appId = String(parts.appId || 'local-router').trim() || 'local-router';
  const machineIdHash = String(parts.machineIdHash || '').trim().toLowerCase();
  const devicePubHash = String(parts.devicePubHash || '').trim().toLowerCase();
  return `app3:${sha3Hex(Buffer.from(`lr-app-machine-v1|${appId}|${machineIdHash}|${devicePubHash}`, 'utf8'))}`;
}

export function computePqcBindingHash(parts: {
  accountId: string;
  emailHash: string;
  provider: string;
  deviceId: string;
  devicePubHash: string;
}): string | null {
  const fields = [parts.accountId, parts.emailHash, parts.provider, parts.deviceId, parts.devicePubHash];
  if (fields.some((v) => typeof v !== 'string' || !v.trim())) return null;
  const material = `lr-app-bind-v1|${fields.map((v) => v.trim()).join('|')}`;
  return `pqc3:${sha3Hex(Buffer.from(material, 'utf8'))}`;
}

export function signingKeyFingerprint(publicKeyBytes: Uint8Array): string {
  return `sha3:${sha3Hex(publicKeyBytes).slice(0, 16)}`;
}

export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalizeJson(v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`).join(',')}}`;
}

export function canonicalLeaseMessage(lease: AppEntitlementLease): Uint8Array {
  return new Uint8Array(Buffer.from(`${LEASE_DOMAIN_PREFIX}${canonicalizeJson(lease)}`, 'utf8'));
}

/** Verify an ML-DSA-65 signed entitlement lease locally (fail-closed). */
export function verifyAppLease(input: {
  lease: AppEntitlementLease | null | undefined;
  signatureB64: string;
  signingPublicKeyB64: string;
  expectedDevicePubHash?: string | null;
  expectedMachineIdHash?: string | null;
  expectedAppMachineHash?: string | null;
  expectedEmail?: string | null;
  now?: Date;
}): LeaseVerificationResult {
  const {
    lease,
    signatureB64,
    signingPublicKeyB64,
    expectedDevicePubHash = null,
    expectedMachineIdHash = null,
    expectedAppMachineHash = null,
    expectedEmail = null,
    now = new Date()
  } = input;
  if (!lease || typeof lease !== 'object') return { valid: false, reason: 'missing_lease' };
  if (lease.schema !== 1) return { valid: false, reason: 'unsupported_schema' };
  if (typeof signatureB64 !== 'string' || typeof signingPublicKeyB64 !== 'string') {
    return { valid: false, reason: 'missing_signature' };
  }

  let pubKeyBytes: Uint8Array;
  let sigBytes: Uint8Array;
  try {
    pubKeyBytes = base64urlDecode(signingPublicKeyB64);
    sigBytes = base64urlDecode(signatureB64);
  } catch {
    return { valid: false, reason: 'malformed_encoding' };
  }
  if (pubKeyBytes.length !== ML_DSA_PUBLIC_KEY_BYTES || sigBytes.length !== ML_DSA_SIGNATURE_BYTES) {
    return { valid: false, reason: 'invalid_key_or_sig_length' };
  }

  const expectedKeyId = signingKeyFingerprint(pubKeyBytes);
  if (!safeStrEqual(String(lease.keyId || ''), expectedKeyId)) {
    return { valid: false, reason: 'key_id_mismatch' };
  }

  let sigOk = false;
  try {
    sigOk = ml_dsa65.verify(sigBytes, canonicalLeaseMessage(lease), pubKeyBytes);
  } catch {
    sigOk = false;
  }
  if (!sigOk) return { valid: false, reason: 'invalid_signature' };

  const recomputed = computePqcBindingHash({
    accountId: lease.accountId,
    emailHash: lease.emailHash,
    provider: lease.provider,
    deviceId: lease.deviceId,
    devicePubHash: lease.devicePubHash
  });
  if (!recomputed || !safeStrEqual(String(lease.pqcBindingHash || ''), recomputed)) {
    return { valid: false, reason: 'pqc_binding_mismatch' };
  }

  if (expectedDevicePubHash && !safeStrEqual(String(lease.devicePubHash || ''), expectedDevicePubHash)) {
    return { valid: false, reason: 'device_key_mismatch' };
  }

  if (lease.machineIdHash) {
    const recomputedAppHash = computeAppMachineHash({
      appId: lease.appId || 'local-router',
      machineIdHash: lease.machineIdHash,
      devicePubHash: lease.devicePubHash
    });
    if (!safeStrEqual(String(lease.appMachineHash || ''), recomputedAppHash)) {
      return { valid: false, reason: 'app_machine_hash_mismatch' };
    }
    if (expectedMachineIdHash && !safeStrEqual(String(lease.machineIdHash), expectedMachineIdHash.trim().toLowerCase())) {
      return { valid: false, reason: 'machine_hash_mismatch' };
    }
  }
  if (expectedAppMachineHash && !safeStrEqual(String(lease.appMachineHash || ''), expectedAppMachineHash)) {
    return { valid: false, reason: 'app_machine_hash_mismatch' };
  }

  if (expectedEmail) {
    const expectedHash = computeEmailHash(expectedEmail);
    if (!expectedHash || !safeStrEqual(String(lease.emailHash || ''), expectedHash)) {
      return { valid: false, reason: 'email_mismatch' };
    }
  }

  const expiresMs = Date.parse(String(lease.expiresAt || ''));
  if (!Number.isFinite(expiresMs) || expiresMs <= now.getTime()) {
    return { valid: false, reason: 'lease_expired' };
  }

  return { valid: true, lease };
}

/** Decapsulate an ML-KEM-768 + AES-256-GCM wrapped renew token into process memory. */
export function unwrapSecretWithClientKey(secretKeyB64: string, payload: WrappedSecretPayload): string {
  const sharedSecret = ml_kem768.decapsulate(
    base64urlDecode(payload.encapsulationB64),
    base64urlDecode(secretKeyB64)
  );
  const nonce = Buffer.from(base64urlDecode(payload.nonceB64));
  const combined = Buffer.from(base64urlDecode(payload.wrappedB64));
  if (combined.length < 16) throw new Error('wrapped ciphertext truncated');
  const tag = combined.subarray(combined.length - 16);
  const ciphertext = combined.subarray(0, combined.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(sharedSecret), nonce);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plain.toString('utf8');
}

export function deviceIdentityPath(): string {
  return path.join(resolveAccountIdentityDir().dir, 'device-pqc-identity.json');
}

export function accountLeasePath(): string {
  return path.join(resolveAccountIdentityDir().dir, 'account-lease.json');
}

export function controlPlaneBaseUrl(override?: string | null): string {
  const raw = (override || process.env.LOCAL_ROUTER_CONTROL_PLANE_URL || DEFAULT_CONTROL_PLANE_URL).trim();
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('invalid control plane URL');
  }
  const isLoopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '::1' || parsed.hostname === '[::1]';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    throw new Error('control plane URL must use https:// (http:// is allowed for loopback only)');
  }
  return parsed.origin;
}

const TRANSIENT_HTTP_STATUSES = new Set([500, 502, 503, 504]);
const TLS_ERROR_CODE_RE = /(?:UNABLE_TO_VERIFY|SELF_SIGNED|CERT_|ERR_TLS_|ERR_CERT_|DEPTH_ZERO_SELF_SIGNED)/i;
const TRANSIENT_NET_CODE_RE = /(?:UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ECONNREFUSED|ENOTFOUND|EPIPE)/i;

function extractFetchErrorDetails(err: unknown): {
  code: string;
  message: string;
  isTls: boolean;
  isTransient: boolean;
} {
  let code = '';
  let message = '';
  let cursor: any = err;
  for (let depth = 0; depth < 4 && cursor; depth += 1) {
    if (!code && typeof cursor.code === 'string' && cursor.code.trim()) {
      code = cursor.code.trim();
    }
    if (typeof cursor.message === 'string' && cursor.message.trim() && cursor.message.trim() !== 'fetch failed') {
      message = cursor.message.trim();
    }
    if (Array.isArray(cursor.errors) && cursor.errors.length > 0 && !cursor.cause) {
      cursor = cursor.errors[0];
    } else {
      cursor = cursor.cause;
    }
  }
  const fallbackMsg = err instanceof Error ? err.message : String(err || 'network error');
  const finalMsg = message || fallbackMsg;
  const combined = `${code} ${finalMsg}`;
  const isTls = TLS_ERROR_CODE_RE.test(combined);
  const isTransient = !isTls && (TRANSIENT_NET_CODE_RE.test(combined) || /fetch failed/i.test(fallbackMsg));
  return { code, message: finalMsg, isTls, isTransient };
}

function nodeRequestIpv4(urlStr: string, init: RequestInit, timeoutMs = 15_000): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    const parsed = new URL(urlStr);
    const transport = parsed.protocol === 'http:' ? http : https;
    const headers: Record<string, string> = {};
    if (init.headers) {
      new Headers(init.headers).forEach((value, key) => {
        headers[key] = value;
      });
    }
    const bodyText = typeof init.body === 'string' ? init.body : undefined;
    if (bodyText !== undefined && !headers['content-length']) {
      headers['content-length'] = String(Buffer.byteLength(bodyText, 'utf8'));
    }
    const req = transport.request(
      parsed,
      {
        method: init.method || 'GET',
        headers,
        family: 4,
        timeout: timeoutMs,
        ...(parsed.protocol === 'https:' ? { rejectUnauthorized: true } : {})
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          const outHeaders = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === 'string') outHeaders.set(k, v);
            else if (Array.isArray(v)) outHeaders.set(k, v.join(', '));
          }
          resolve(new globalThis.Response(Buffer.concat(chunks), { status: res.statusCode || 502, headers: outHeaders }));
        });
      }
    );
    req.on('timeout', () => {
      const timeoutErr = new Error('IPv4 fallback request timed out') as Error & { code?: string };
      timeoutErr.code = 'ETIMEDOUT';
      req.destroy(timeoutErr);
    });
    req.on('error', reject);
    if (bodyText !== undefined) req.write(bodyText);
    req.end();
  });
}

function formatControlPlaneNetworkError(urlStr: string, err: unknown): Error & { status?: number; code?: string } {
  const details = extractFetchErrorDetails(err);
  let target = urlStr;
  try {
    const u = new URL(urlStr);
    target = `${u.origin}${u.pathname}`;
  } catch { /* keep raw */ }
  const codePart = details.code ? `${details.code} — ` : '';
  const hint = details.isTls
    ? ' (TLS certificate verification failed — check system clock, HTTPS-inspecting antivirus/proxy, or NODE_USE_SYSTEM_CA=1)'
    : details.isTransient
      ? ' (network/DNS/IPv6 error — check internet, firewall, VPN, or retry)'
      : '';
  const wrapped = new Error(`could not reach ${target}: ${codePart}${details.message}${hint}`) as Error & {
    status?: number;
    code?: string;
  };
  wrapped.status = 502;
  if (details.code) wrapped.code = details.code;
  else if (details.isTls) wrapped.code = 'tls_error';
  else wrapped.code = 'network_error';
  return wrapped;
}

/**
 * Resilient control-plane fetch wrapper:
 *   - Retries once on transient HTTP 500/502/503/504 or socket/DNS errors.
 *   - When using the real global `fetch` (no custom `fetchImpl` mock), falls
 *     back once to Node `https.request({ family: 4, rejectUnauthorized: true })`
 *     to bypass flaky Windows/WSL IPv6/undici Happy Eyeballs drops.
 *   - Never swallows `err.cause` (surfaces exact TLS/network error codes without
 *     leaking any Authorization header or bearer secret).
 */
export async function controlPlaneFetch(
  url: string,
  init: RequestInit,
  options: {
    fetchImpl?: typeof fetch;
    maxRetries?: number;
    retryDelayMs?: number;
    retryOn5xx?: boolean;
    ipv4Fallback?: boolean;
  } = {}
): Promise<Response> {
  const fetchFn = options.fetchImpl || fetch;
  const maxRetries = options.maxRetries ?? 1;
  const retryDelayMs = options.retryDelayMs ?? 1100;
  const retryOn5xx = options.retryOn5xx !== false;
  const canUseIpv4Fallback = !options.fetchImpl && options.ipv4Fallback !== false;

  let attempt = 0;
  let lastError: unknown = null;
  for (;;) {
    try {
      const res = await fetchFn(url, init);
      if (retryOn5xx && TRANSIENT_HTTP_STATUSES.has(res.status) && attempt < maxRetries) {
        attempt += 1;
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      const details = extractFetchErrorDetails(err);
      if (canUseIpv4Fallback && !details.isTls && details.isTransient) {
        try {
          return await nodeRequestIpv4(url, init);
        } catch (ipv4Err) {
          lastError = ipv4Err;
        }
      }
      if (details.isTransient && attempt < maxRetries) {
        attempt += 1;
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        continue;
      }
      throw formatControlPlaneNetworkError(url, lastError);
    }
  }
}

function defaultPlatformName(): 'macos' | 'windows' | 'linux' {
  return getRuntimeEnvironmentInfo().hostPlatform;
}

function defaultDeviceId(devicePubHash: string): string {
  const rawHost = os.hostname().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'local-router';
  return `${rawHost}-${devicePubHash.slice(0, 8)}`;
}

function readValidDevicePqcIdentity(filePath: string): DevicePqcIdentity | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as DevicePqcIdentity;
    if (
      parsed &&
      parsed.schema === 1 &&
      typeof parsed.deviceId === 'string' &&
      typeof parsed.publicKeyB64 === 'string' &&
      typeof parsed.secretKeyB64 === 'string' &&
      isValidMlKemPublicKeyB64(parsed.publicKeyB64)
    ) {
      const devicePubHash = computeDevicePubHash(parsed.publicKeyB64)!;
      return { ...parsed, devicePubHash };
    }
  } catch {
    // Possibly mid-write or corrupt; caller handles retry/regeneration.
  }
  return null;
}

/** Load or generate this machine's persistent ML-KEM-768 pairing identity (0600). */
export function ensureDevicePqcIdentity(): DevicePqcIdentity {
  const filePath = deviceIdentityPath();
  const existing = readValidDevicePqcIdentity(filePath);
  if (existing) return existing;

  const keys = ml_kem768.keygen();
  const publicKeyB64 = base64urlEncode(keys.publicKey);
  const secretKeyB64 = base64urlEncode(keys.secretKey);
  const devicePubHash = computeDevicePubHash(publicKeyB64)!;
  const identity: DevicePqcIdentity = {
    schema: 1,
    deviceId: defaultDeviceId(devicePubHash),
    algorithm: 'ML-KEM-768',
    publicKeyB64,
    secretKeyB64,
    devicePubHash,
    bridgeKeyEpoch: 1,
    createdAt: new Date().toISOString()
  };
  const payload = `${JSON.stringify(identity, null, 2)}\n`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });

  // Atomic race-free creation: write to a private temp file first, then link
  // exclusively into `filePath` so two concurrent processes booting against a
  // fresh config dir never overwrite each other's ML-KEM-768 keypair.
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.linkSync(tmpPath, filePath);
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    return identity;
  } catch (err: any) {
    if (err?.code === 'EEXIST') {
      try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
      const winner = readValidDevicePqcIdentity(filePath);
      if (winner) return winner;
      // Existing file was invalid/corrupt: replace atomically.
      const replaceTmp = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(replaceTmp, payload, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(replaceTmp, filePath);
      return identity;
    }
    // Filesystems without hard-link support (rare): fall back to atomic rename.
    fs.renameSync(tmpPath, filePath);
    return identity;
  }
}

/** Full 64-char SHA3-256 hash of a bridge access key (matches local-router-dot-com). */
export function bridgeKeyHash(accessKey: string): string {
  return sha3Hex(Buffer.from(`lr-bridge-fp-v1:${accessKey.trim()}`, 'utf8'));
}

/** Short non-secret SHA3-256 fingerprint for any bridge access key (`sha3:<16-hex>`). */
export function bridgeKeyFingerprint(accessKey: string): string {
  return `sha3:${bridgeKeyHash(accessKey).slice(0, 16)}`;
}

/**
 * Derive this machine's built-in 256-bit PQC bridge access key (`lrk_<64-hex>`)
 * strictly in memory from its local ML-KEM-768 private identity + deviceId +
 * rotation epoch. Never written in plaintext to disk and requires zero external
 * `pqc-secrets` setup for new users.
 */
export function deriveMachineBridgeAccessKey(identity: DevicePqcIdentity = ensureDevicePqcIdentity()): MachineBridgeKeyResult {
  const epoch = Number.isInteger(identity.bridgeKeyEpoch) && (identity.bridgeKeyEpoch as number) >= 1
    ? (identity.bridgeKeyEpoch as number)
    : 1;
  const secretBytes = Buffer.from(base64urlDecode(identity.secretKeyB64));
  const prefix = Buffer.from('lr-machine-bridge-key-v1|', 'utf8');
  const suffix = Buffer.from(`|${identity.deviceId}|${identity.devicePubHash}|${epoch}`, 'utf8');
  const accessKey = `lrk_${sha3Hex(Buffer.concat([prefix, secretBytes, suffix]))}`;
  return {
    accessKey,
    deviceId: identity.deviceId,
    devicePubHash: identity.devicePubHash,
    epoch,
    fingerprint: bridgeKeyFingerprint(accessKey)
  };
}

/** Increment this machine's bridge key epoch (0600) and derive a fresh key. */
export function rotateMachineBridgeAccessKey(): MachineBridgeKeyResult {
  const identity = ensureDevicePqcIdentity();
  const nextEpoch = (Number.isInteger(identity.bridgeKeyEpoch) && (identity.bridgeKeyEpoch as number) >= 1
    ? (identity.bridgeKeyEpoch as number)
    : 1) + 1;
  const updated: DevicePqcIdentity = { ...identity, bridgeKeyEpoch: nextEpoch };
  const filePath = deviceIdentityPath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(filePath, `${JSON.stringify(updated, null, 2)}\n`, { mode: 0o600 });
  invalidateAccountLeaseCache();
  return deriveMachineBridgeAccessKey(updated);
}

interface CachedLeaseEval {
  cacheKey: string;
  status: AccountLeaseStatus;
}

let cachedLeaseEval: CachedLeaseEval | null = null;

function fileStatTag(filePath: string): string {
  try {
    const st = fs.statSync(filePath);
    return `${st.mtimeMs}:${st.size}:${st.ino}`;
  } catch {
    return 'missing';
  }
}

export function invalidateAccountLeaseCache(): void {
  cachedLeaseEval = null;
}

export function loadPersistedAccountLease(): PersistedAccountLease | null {
  const filePath = accountLeasePath();
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as PersistedAccountLease;
    if (!parsed || parsed.schema !== 1 || !parsed.lease) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function savePersistedAccountLease(record: PersistedAccountLease): void {
  const filePath = accountLeasePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(filePath, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  invalidateAccountLeaseCache();
}

export function unpairLocalAccount(): boolean {
  const filePath = accountLeasePath();
  invalidateAccountLeaseCache();
  if (!fs.existsSync(filePath)) return false;
  fs.unlinkSync(filePath);
  return true;
}

export function isLeaseRequiredForRemoteBridge(): boolean {
  const raw = String(process.env.LOCAL_ROUTER_REQUIRE_LEASE || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes';
}

/** Evaluate this machine's current PQC pairing & ML-DSA-65 lease validity. */
export function evaluateAccountLeaseStatus(now: Date = new Date()): AccountLeaseStatus {
  const requireLease = isLeaseRequiredForRemoteBridge();
  const machineIdHash = getHardwareMachineIdHash();
  const runtimeInfo = getRuntimeEnvironmentInfo();
  const defaultUrl = (() => {
    try { return controlPlaneBaseUrl(); } catch { return DEFAULT_CONTROL_PLANE_URL; }
  })();
  const nowMs = now.getTime();
  const isRealtimeNow = Math.abs(Date.now() - nowMs) < 60_000;
  const leasePath = accountLeasePath();
  const identityPath = deviceIdentityPath();
  const cacheKey = isRealtimeNow
    ? `${leasePath}|${fileStatTag(leasePath)}|${identityPath}|${fileStatTag(identityPath)}|${machineIdHash}|${requireLease ? 1 : 0}|${defaultUrl}|${Math.floor(nowMs / 15_000)}`
    : '';
  if (isRealtimeNow && cachedLeaseEval && cachedLeaseEval.cacheKey === cacheKey) {
    const s = cachedLeaseEval.status;
    const leaseNotExpired = !s.leaseExpiresAt || Date.parse(s.leaseExpiresAt) > nowMs;
    const tierNotExpired = !s.tierExpiresAt || Date.parse(s.tierExpiresAt) > nowMs;
    if (!s.valid || (leaseNotExpired && tierNotExpired)) {
      return s;
    }
  }
  const cacheResult = (status: AccountLeaseStatus): AccountLeaseStatus => {
    if (isRealtimeNow && cacheKey) {
      cachedLeaseEval = { cacheKey, status };
    }
    return status;
  };
  const persisted = loadPersistedAccountLease();
  if (!persisted) {
    let deviceId: string | null = null;
    let devicePubHash: string | null = null;
    let appMachineHash: string | null = null;
    try {
      const id = ensureDevicePqcIdentity();
      deviceId = id.deviceId;
      devicePubHash = id.devicePubHash;
      appMachineHash = computeAppMachineHash({ appId: 'local-router', machineIdHash, devicePubHash });
    } catch { /* ignore */ }
    return {
      paired: false,
      valid: false,
      reason: 'not_paired',
      requireLease,
      remoteBridgeEntitled: !requireLease,
      deviceId,
      devicePubHash,
      machineIdHash,
      appMachineHash,
      hostPlatform: runtimeInfo.hostPlatform,
      runtimeEnvironment: runtimeInfo.runtimeEnvironment,
      sharedHostIdentity: runtimeInfo.sharedHostIdentity,
      accountInferenceKeyHash: null,
      scopedInferenceKeys: [],
      pqcBindingHash: null,
      email: null,
      provider: null,
      tier: 'free',
      tierExpiresAt: null,
      leaseExpiresAt: null,
      entitlements: null,
      signingKeyFingerprint: null,
      inferenceEndpoint: null,
      tunnelHostname: null,
      controlPlaneUrl: defaultUrl
    };
  }

  let localIdentity: DevicePqcIdentity;
  try {
    localIdentity = ensureDevicePqcIdentity();
  } catch {
    return {
      paired: true,
      valid: false,
      reason: 'device_identity_unavailable',
      requireLease,
      remoteBridgeEntitled: false,
      deviceId: persisted.deviceId || null,
      devicePubHash: null,
      machineIdHash,
      appMachineHash: null,
      hostPlatform: runtimeInfo.hostPlatform,
      runtimeEnvironment: runtimeInfo.runtimeEnvironment,
      sharedHostIdentity: runtimeInfo.sharedHostIdentity,
      accountInferenceKeyHash: null,
      scopedInferenceKeys: [],
      pqcBindingHash: persisted.lease?.pqcBindingHash || null,
      email: persisted.email || null,
      provider: persisted.provider || null,
      tier: persisted.lease?.tier || 'free',
      tierExpiresAt: persisted.lease?.tierExpiresAt || null,
      leaseExpiresAt: persisted.lease?.expiresAt || null,
      entitlements: persisted.lease?.entitlements || null,
      signingKeyFingerprint: persisted.signingKeyFingerprint || null,
      inferenceEndpoint: persisted.inferenceEndpoint || null,
      tunnelHostname: persisted.tunnelHostname || null,
      controlPlaneUrl: persisted.controlPlaneUrl || defaultUrl
    };
  }

  const appMachineHash = computeAppMachineHash({
    appId: persisted.lease?.appId || 'local-router',
    machineIdHash,
    devicePubHash: localIdentity.devicePubHash
  });
  const verified = verifyAppLease({
    lease: persisted.lease,
    signatureB64: persisted.signatureB64,
    signingPublicKeyB64: persisted.signingPublicKeyB64,
    expectedDevicePubHash: localIdentity.devicePubHash,
    expectedMachineIdHash: machineIdHash,
    expectedEmail: persisted.email,
    now
  });

  const remoteBridgeEntitled = verified.valid && Boolean(persisted.lease?.entitlements?.remoteBridge);
  const rawAccountKeyHash = verified.valid ? String(persisted.lease?.accountInferenceKeyHash || '').trim().toLowerCase() : '';
  const accountInferenceKeyHash = SHA3_HEX_RE.test(rawAccountKeyHash) ? rawAccountKeyHash : null;
  const scopedInferenceKeys: ScopedInferenceKeyEntry[] = verified.valid && Array.isArray(persisted.lease?.scopedInferenceKeys)
    ? persisted.lease.scopedInferenceKeys
        .filter((k): k is ScopedInferenceKeyEntry => (
          Boolean(k)
          && typeof k === 'object'
          && (k.scope === 'team' || k.scope === 'subkey')
          && typeof k.keyHash === 'string'
          && SHA3_HEX_RE.test(k.keyHash.trim().toLowerCase())
          && typeof k.teamId === 'string'
          && Boolean(k.teamId.trim())
        ))
        .map((k) => ({
          scope: k.scope,
          keyHash: k.keyHash.trim().toLowerCase(),
          keyPrefix: String(k.keyPrefix || '').slice(0, 32),
          teamId: k.teamId.trim().slice(0, 64),
          teamName: String(k.teamName || '').slice(0, 64),
          teamSlug: String(k.teamSlug || '').slice(0, 48),
          parentKeyPrefix: String(k.parentKeyPrefix || '').slice(0, 32),
          ...(k.keyId ? { keyId: String(k.keyId).slice(0, 64) } : {}),
          ...(k.label ? { label: String(k.label).slice(0, 64) } : {}),
          ...(k.roleTag ? { roleTag: String(k.roleTag).slice(0, 24) } : {}),
          ...(k.expiresAt ? { expiresAt: String(k.expiresAt).slice(0, 40) } : {})
        }))
    : [];
  return cacheResult({
    paired: true,
    valid: verified.valid,
    reason: verified.valid ? null : (verified.reason || 'invalid_lease'),
    requireLease,
    remoteBridgeEntitled,
    deviceId: persisted.deviceId,
    devicePubHash: localIdentity.devicePubHash,
    machineIdHash,
    appMachineHash,
    hostPlatform: runtimeInfo.hostPlatform,
    runtimeEnvironment: runtimeInfo.runtimeEnvironment,
    sharedHostIdentity: runtimeInfo.sharedHostIdentity,
    accountInferenceKeyHash,
    scopedInferenceKeys,
    pqcBindingHash: persisted.lease?.pqcBindingHash || null,
    email: persisted.email,
    provider: persisted.provider,
    tier: verified.valid ? persisted.lease.tier : 'free',
    tierExpiresAt: persisted.lease?.tierExpiresAt || null,
    leaseExpiresAt: persisted.lease?.expiresAt || null,
    entitlements: verified.valid ? persisted.lease.entitlements : null,
    signingKeyFingerprint: persisted.signingKeyFingerprint || null,
    inferenceEndpoint: remoteBridgeEntitled ? (persisted.inferenceEndpoint || 'https://inference.local-router.com/v1') : null,
    tunnelHostname: persisted.tunnelHostname || null,
    controlPlaneUrl: persisted.controlPlaneUrl || defaultUrl
  });
}

/**
 * Pair this running Local Router instance with local-router.com using a
 * single-use OAuth pairing code (`lrp_...`). Verifies the returned ML-DSA-65
 * signature and SHA3-256 PQC binding hash BEFORE saving to disk.
 */
function persistUnwrappedTunnelToken(identity: DevicePqcIdentity, wrapped: WrappedSecretPayload | null | undefined): void {
  if (!wrapped || !wrapped.encapsulationB64 || !wrapped.wrappedB64 || !wrapped.nonceB64) return;
  const plainToken = unwrapSecretWithClientKey(identity.secretKeyB64, wrapped).trim();
  if (plainToken.length < 20 || plainToken.length > 4096 || /\s/.test(plainToken)) return;
  const tokenPath = machineConfigPath('cloudflared-bridge.token');
  fs.mkdirSync(path.dirname(tokenPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(tokenPath, `${plainToken}\n`, { mode: 0o600 });
}

export async function pairWithControlPlane(options: {
  pairingCode: string;
  email?: string;
  label?: string;
  clientKind?: 'desktop' | 'cli' | 'cloud';
  controlPlaneUrl?: string;
  bridgeKeyHashOverride?: string;
  fetchImpl?: typeof fetch;
}): Promise<AccountLeaseStatus> {
  const pairingCode = String(options.pairingCode || '').trim();
  if (!pairingCode.startsWith('lrp_')) {
    throw new Error('pairingCode must start with lrp_ (generate one from https://local-router.com/dashboard)');
  }
  const baseUrl = controlPlaneBaseUrl(options.controlPlaneUrl);
  const identity = ensureDevicePqcIdentity();
  const machineIdHash = getHardwareMachineIdHash();
  const derivedKeyHash = options.bridgeKeyHashOverride || bridgeKeyHash(deriveMachineBridgeAccessKey(identity).accessKey);
  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/devices/pair`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        pairingCode,
        deviceId: identity.deviceId,
        platform: defaultPlatformName(),
        clientKind: options.clientKind || getRuntimeEnvironmentInfo().defaultClientKind,
        label: options.label || os.hostname().slice(0, 80),
        mlKemPublicKey: identity.publicKeyB64,
        appId: 'local-router',
        machineIdHash,
        bridgeKeyHash: derivedKeyHash
      })
    },
    { fetchImpl: options.fetchImpl, retryOn5xx: false }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok || !body.lease || !body.signatureB64 || !body.signingPublicKeyB64) {
    const err = new Error(String(body.error || `pairing failed (HTTP ${res.status})`)) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }

  const emailToCheck = options.email || body.email;
  const check = verifyAppLease({
    lease: body.lease as AppEntitlementLease,
    signatureB64: String(body.signatureB64),
    signingPublicKeyB64: String(body.signingPublicKeyB64),
    expectedDevicePubHash: identity.devicePubHash,
    expectedMachineIdHash: machineIdHash,
    expectedEmail: emailToCheck
  });
  if (!check.valid) {
    throw new Error(`control plane returned an invalid PQC lease (${check.reason})`);
  }

  if (body.wrappedTunnelToken) {
    persistUnwrappedTunnelToken(identity, body.wrappedTunnelToken as WrappedSecretPayload);
  }

  const nowIso = new Date().toISOString();
  savePersistedAccountLease({
    schema: 1,
    controlPlaneUrl: baseUrl,
    deviceId: identity.deviceId,
    email: String(body.email || options.email || ''),
    provider: String(body.provider || body.lease.provider || 'google'),
    algorithm: 'ML-DSA-65',
    lease: body.lease as AppEntitlementLease,
    signatureB64: String(body.signatureB64),
    signingPublicKeyB64: String(body.signingPublicKeyB64),
    signingKeyFingerprint: String(body.signingKeyFingerprint || body.lease.keyId),
    wrappedAccessSecret: body.wrappedAccessSecret || null,
    inferenceEndpoint: typeof body.inferenceEndpoint === 'string' ? body.inferenceEndpoint : null,
    tunnelHostname: typeof body.tunnelHostname === 'string' ? body.tunnelHostname : null,
    pairedAt: nowIso,
    updatedAt: nowIso
  });

  return evaluateAccountLeaseStatus();
}

/** Renew the ML-DSA-65 signed lease by decapsulating the ML-KEM-768 renew token in memory. */
export async function refreshLeaseFromControlPlane(options: {
  bridgeActive?: boolean;
  bridgeKeyHash?: string;
  fetchImpl?: typeof fetch;
  maxRetries?: number;
  retryDelayMs?: number;
} = {}): Promise<AccountLeaseStatus> {
  const persisted = loadPersistedAccountLease();
  if (!persisted) throw new Error('this Local Router instance is not paired yet');
  if (!persisted.wrappedAccessSecret) {
    throw new Error('no ML-KEM-768 wrapped renew credential stored — re-pair with a fresh pairing code');
  }
  const identity = ensureDevicePqcIdentity();
  const machineIdHash = getHardwareMachineIdHash();
  const currentKeyHash = options.bridgeKeyHash || bridgeKeyHash(deriveMachineBridgeAccessKey(identity).accessKey);
  const baseUrl = controlPlaneBaseUrl(persisted.controlPlaneUrl);
  const bearerSecret = unwrapSecretWithClientKey(identity.secretKeyB64, persisted.wrappedAccessSecret);

  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/devices/lease`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${bearerSecret}`
      },
      body: JSON.stringify({
        deviceId: identity.deviceId,
        mlKemPublicKey: identity.publicKeyB64,
        appId: 'local-router',
        machineIdHash,
        bridgeKeyHash: currentKeyHash,
        ...(typeof options.bridgeActive === 'boolean' ? { bridgeActive: options.bridgeActive } : {})
      })
    },
    {
      fetchImpl: options.fetchImpl,
      ...(options.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
      ...(options.retryDelayMs !== undefined ? { retryDelayMs: options.retryDelayMs } : {})
    }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok || !body.lease || !body.signatureB64 || !body.signingPublicKeyB64) {
    const err = new Error(String(body.error || `lease renewal failed (HTTP ${res.status})`)) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }

  const check = verifyAppLease({
    lease: body.lease as AppEntitlementLease,
    signatureB64: String(body.signatureB64),
    signingPublicKeyB64: String(body.signingPublicKeyB64),
    expectedDevicePubHash: identity.devicePubHash,
    expectedMachineIdHash: machineIdHash,
    expectedEmail: persisted.email
  });
  if (!check.valid) {
    throw new Error(`renewed PQC lease failed verification (${check.reason})`);
  }

  if (body.wrappedTunnelToken) {
    persistUnwrappedTunnelToken(identity, body.wrappedTunnelToken as WrappedSecretPayload);
  }

  savePersistedAccountLease({
    ...persisted,
    lease: body.lease as AppEntitlementLease,
    signatureB64: String(body.signatureB64),
    signingPublicKeyB64: String(body.signingPublicKeyB64),
    signingKeyFingerprint: String(body.signingKeyFingerprint || body.lease.keyId),
    inferenceEndpoint: typeof body.inferenceEndpoint === 'string' ? body.inferenceEndpoint : (persisted.inferenceEndpoint ?? null),
    tunnelHostname: typeof body.tunnelHostname === 'string' ? body.tunnelHostname : (persisted.tunnelHostname ?? null),
    updatedAt: new Date().toISOString()
  });

  return evaluateAccountLeaseStatus();
}

export interface RemoteTiedDevice {
  deviceId: string;
  platform: string;
  clientKind: string;
  label: string | null;
  devicePubHash?: string | null;
  pqcBindingHash?: string | null;
  machineIdHash?: string | null;
  appMachineHash?: string | null;
  bridgeActive?: number | null;
  bridgeLastSeenAt?: string | null;
  provider?: string | null;
  leaseExpiresAt?: string | null;
  firstSeenAt?: string | null;
  lastSeenAt?: string | null;
  isPrimary?: boolean | null;
  tunnelHostname?: string | null;
}

export interface RemoteDeviceListResult {
  devices: RemoteTiedDevice[];
  usage: { deviceCount: number; maxDevices: number };
  quotas: { tier: string; maxBlobs: number; maxBlobBytes: number; maxDevices: number };
  primaryDeviceId?: string | null;
}

function unwrapAccountBearer(): { baseUrl: string; bearerSecret: string; currentDeviceId: string } {
  const persisted = loadPersistedAccountLease();
  if (!persisted) {
    const err = new Error('this Local Router instance is not paired to an account') as Error & { status?: number; code?: string };
    err.status = 401;
    err.code = 'not_paired';
    throw err;
  }
  if (!persisted.wrappedAccessSecret) {
    const err = new Error('no ML-KEM-768 wrapped account credential stored — re-pair with a fresh pairing code') as Error & { status?: number; code?: string };
    err.status = 401;
    err.code = 'missing_wrapped_secret';
    throw err;
  }
  const identity = ensureDevicePqcIdentity();
  return {
    baseUrl: controlPlaneBaseUrl(persisted.controlPlaneUrl),
    bearerSecret: unwrapSecretWithClientKey(identity.secretKeyB64, persisted.wrappedAccessSecret),
    currentDeviceId: identity.deviceId
  };
}

/** List all machines tied to the paired account (using ML-KEM-768 unwrapped credential in memory). */
export async function listAccountDevices(
  options: { fetchImpl?: typeof fetch; maxRetries?: number; retryDelayMs?: number } = {}
): Promise<RemoteDeviceListResult> {
  const { baseUrl, bearerSecret } = unwrapAccountBearer();
  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/devices`,
    {
      method: 'GET',
      headers: { authorization: `Bearer ${bearerSecret}` }
    },
    {
      fetchImpl: options.fetchImpl,
      ...(options.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
      ...(options.retryDelayMs !== undefined ? { retryDelayMs: options.retryDelayMs } : {})
    }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const baseMsg = String(body.error || `failed to list tied devices (HTTP ${res.status})`);
    const hint = res.status === 429
      ? ' (rate limit reached — wait a moment and retry)'
      : (res.status >= 500 ? ' (control-plane temporary error — retry shortly)' : '');
    const err = new Error(`${baseMsg}${hint}`) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }
  return {
    devices: Array.isArray(body.devices) ? (body.devices as RemoteTiedDevice[]) : [],
    usage: body.usage || { deviceCount: 0, maxDevices: 3 },
    quotas: body.quotas || { tier: 'free', maxBlobs: 3, maxBlobBytes: 65536, maxDevices: 3 },
    primaryDeviceId: typeof body.primaryDeviceId === 'string' ? body.primaryDeviceId : null
  };
}

/** Rename/edit the friendly label of any machine tied to the paired account. */
export async function renameAccountDevice(
  deviceId: string,
  label: string | null,
  options: { fetchImpl?: typeof fetch } = {}
): Promise<{ updated: true; deviceId: string; label: string | null }> {
  const cleanId = String(deviceId || '').trim();
  if (!/^[a-zA-Z0-9._:-]{3,64}$/.test(cleanId)) {
    const err = new Error('invalid deviceId') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  const { baseUrl, bearerSecret } = unwrapAccountBearer();
  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/devices/${encodeURIComponent(cleanId)}`,
    {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${bearerSecret}`
      },
      body: JSON.stringify({ label })
    },
    { fetchImpl: options.fetchImpl }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const err = new Error(String(body.error || `failed to rename device (HTTP ${res.status})`)) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }
  return { updated: true, deviceId: cleanId, label: body.label ?? null };
}

/** Delete/revoke a machine tied to the paired account (frees its tier quota slot). */
export async function revokeAccountDevice(
  deviceId: string,
  options: { fetchImpl?: typeof fetch } = {}
): Promise<{ revoked: true; deviceId: string; unpairedLocal: boolean }> {
  const cleanId = String(deviceId || '').trim();
  if (!/^[a-zA-Z0-9._:-]{3,64}$/.test(cleanId)) {
    const err = new Error('invalid deviceId') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  const { baseUrl, bearerSecret, currentDeviceId } = unwrapAccountBearer();
  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/devices/${encodeURIComponent(cleanId)}`,
    {
      method: 'DELETE',
      headers: { authorization: `Bearer ${bearerSecret}` }
    },
    { fetchImpl: options.fetchImpl }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const err = new Error(String(body.error || `failed to delete device (HTTP ${res.status})`)) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }
  let unpairedLocal = false;
  if (cleanId === currentDeviceId) {
    unpairedLocal = unpairLocalAccount();
  }
  return { revoked: true, deviceId: cleanId, unpairedLocal };
}

export interface AccountInferenceKeyStatus {
  configured: boolean;
  prefix: string | null;
  createdAt: string | null;
  primaryDeviceId: string | null;
  inferenceEndpoint: string;
  recommendedModel: string;
  tier: string;
  remoteBridgeEntitled: boolean;
}

export interface AccountInferenceKeyCreated extends AccountInferenceKeyStatus {
  inferenceKey: string;
  note?: string;
  leaseRefreshed: boolean;
  leaseRefreshError?: string;
  leaseStatus?: AccountLeaseStatus;
}

/** Read account-level `lrk_` inference API key status (never returns plaintext). */
export async function getAccountInferenceKeyStatus(
  options: { fetchImpl?: typeof fetch } = {}
): Promise<AccountInferenceKeyStatus> {
  const { baseUrl, bearerSecret } = unwrapAccountBearer();
  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/inference-key`,
    {
      method: 'GET',
      headers: { authorization: `Bearer ${bearerSecret}` }
    },
    { fetchImpl: options.fetchImpl }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const err = new Error(String(body.error || `failed to load inference key status (HTTP ${res.status})`)) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }
  return {
    configured: Boolean(body.configured),
    prefix: typeof body.prefix === 'string' ? body.prefix : null,
    createdAt: typeof body.createdAt === 'string' ? body.createdAt : null,
    primaryDeviceId: typeof body.primaryDeviceId === 'string' ? body.primaryDeviceId : null,
    inferenceEndpoint: typeof body.inferenceEndpoint === 'string' && body.inferenceEndpoint.trim()
      ? body.inferenceEndpoint.trim()
      : 'https://inference.local-router.com/v1',
    recommendedModel: typeof body.recommendedModel === 'string' ? body.recommendedModel : 'fallback-models',
    tier: typeof body.tier === 'string' ? body.tier : 'free',
    remoteBridgeEntitled: Boolean(body.remoteBridgeEntitled)
  };
}

/**
 * Generate or rotate the account-level `lrk_` inference API key via the control
 * plane, then immediately refresh this machine's ML-DSA-65 signed lease so the
 * new `accountInferenceKeyHash` verifies end-to-end without manual clicks.
 * The plaintext `lrk_` key is returned ONCE to the caller and never persisted.
 */
export async function generateAccountInferenceKey(
  options: { fetchImpl?: typeof fetch } = {}
): Promise<AccountInferenceKeyCreated> {
  const { baseUrl, bearerSecret } = unwrapAccountBearer();
  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/inference-key`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${bearerSecret}`
      },
      body: '{}'
    },
    { fetchImpl: options.fetchImpl, retryOn5xx: false }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok || typeof body.inferenceKey !== 'string' || !body.inferenceKey.startsWith('lrk_')) {
    const err = new Error(String(body.error || `failed to generate inference key (HTTP ${res.status})`)) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }

  let leaseRefreshed = false;
  let leaseRefreshError: string | undefined;
  let leaseStatus: AccountLeaseStatus | undefined;
  try {
    leaseStatus = await refreshLeaseFromControlPlane({ fetchImpl: options.fetchImpl });
    leaseRefreshed = true;
  } catch (err: any) {
    leaseRefreshError = String(err?.message || 'lease refresh failed');
  }

  return {
    inferenceKey: body.inferenceKey,
    configured: true,
    prefix: typeof body.prefix === 'string' ? body.prefix : null,
    createdAt: typeof body.createdAt === 'string' ? body.createdAt : null,
    primaryDeviceId: typeof body.primaryDeviceId === 'string' ? body.primaryDeviceId : null,
    inferenceEndpoint: typeof body.inferenceEndpoint === 'string' && body.inferenceEndpoint.trim()
      ? body.inferenceEndpoint.trim()
      : 'https://inference.local-router.com/v1',
    recommendedModel: typeof body.recommendedModel === 'string' ? body.recommendedModel : 'fallback-models',
    tier: typeof body.tier === 'string' ? body.tier : 'free',
    remoteBridgeEntitled: Boolean(body.remoteBridgeEntitled),
    ...(typeof body.note === 'string' ? { note: body.note } : {}),
    leaseRefreshed,
    ...(leaseRefreshError ? { leaseRefreshError } : {}),
    ...(leaseStatus ? { leaseStatus } : {})
  };
}

/**
 * Revoke the account-level `lrk_` inference API key and immediately refresh
 * this machine's ML-DSA-65 lease so the revoked hash stops verifying locally.
 */
export async function revokeAccountInferenceKey(
  options: { fetchImpl?: typeof fetch } = {}
): Promise<{ revoked: true; leaseRefreshed: boolean; leaseRefreshError?: string; leaseStatus?: AccountLeaseStatus }> {
  const { baseUrl, bearerSecret } = unwrapAccountBearer();
  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/inference-key`,
    {
      method: 'DELETE',
      headers: { authorization: `Bearer ${bearerSecret}` }
    },
    { fetchImpl: options.fetchImpl }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const err = new Error(String(body.error || `failed to revoke inference key (HTTP ${res.status})`)) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }

  let leaseRefreshed = false;
  let leaseRefreshError: string | undefined;
  let leaseStatus: AccountLeaseStatus | undefined;
  try {
    leaseStatus = await refreshLeaseFromControlPlane({ fetchImpl: options.fetchImpl });
    leaseRefreshed = true;
  } catch (err: any) {
    leaseRefreshError = String(err?.message || 'lease refresh failed');
  }

  return {
    revoked: true,
    leaseRefreshed,
    ...(leaseRefreshError ? { leaseRefreshError } : {}),
    ...(leaseStatus ? { leaseStatus } : {})
  };
}

/** Select which paired machine serves `https://inference.local-router.com/v1` for the account `lrk_` key. */
export async function setPrimaryAccountDevice(
  deviceId: string,
  options: { fetchImpl?: typeof fetch } = {}
): Promise<{ updated: true; primaryDeviceId: string; label: string | null; tunnelHostname: string | null }> {
  const cleanId = String(deviceId || '').trim();
  if (!/^[a-zA-Z0-9._:-]{3,64}$/.test(cleanId)) {
    const err = new Error('invalid deviceId') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  const { baseUrl, bearerSecret } = unwrapAccountBearer();
  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/devices/primary`,
    {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${bearerSecret}`
      },
      body: JSON.stringify({ deviceId: cleanId })
    },
    { fetchImpl: options.fetchImpl }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const err = new Error(String(body.error || `failed to set primary device (HTTP ${res.status})`)) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }
  return {
    updated: true,
    primaryDeviceId: cleanId,
    label: typeof body.label === 'string' ? body.label : null,
    tunnelHostname: typeof body.tunnelHostname === 'string' ? body.tunnelHostname : null
  };
}

// ---------------------------------------------------------------------------
// Team / Organization Pseudo-Persona & Scoped Sub-Keys Control-Plane Client
// ---------------------------------------------------------------------------

const SAFE_TEAM_RESOURCE_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
let lastUnknownKeyRefreshAt = 0;
let inflightUnknownKeyRefresh: Promise<boolean> | null = null;

/**
 * Throttled on-demand ML-DSA-65 lease refresh when a newly minted `lrk_tm_`
 * or `lrk_sk_` key arrives before the periodic lease renewal has run.
 * Cooldown (15s) prevents upstream amplification on brute-force probes.
 */
export async function maybeRefreshLeaseForUnknownScopedKey(
  options: { fetchImpl?: typeof fetch; cooldownMs?: number } = {}
): Promise<boolean> {
  const cooldownMs = options.cooldownMs ?? 15_000;
  const now = Date.now();
  if (inflightUnknownKeyRefresh) return inflightUnknownKeyRefresh;
  if (now - lastUnknownKeyRefreshAt < cooldownMs) return false;
  lastUnknownKeyRefreshAt = now;
  inflightUnknownKeyRefresh = (async () => {
    try {
      const status = await refreshLeaseFromControlPlane({ fetchImpl: options.fetchImpl });
      return status.valid;
    } catch {
      return false;
    } finally {
      inflightUnknownKeyRefresh = null;
    }
  })();
  return inflightUnknownKeyRefresh;
}

/** Test-only reset for the on-demand lease refresh cooldown. */
export function resetUnknownScopedKeyRefreshCooldown(): void {
  lastUnknownKeyRefreshAt = 0;
  inflightUnknownKeyRefresh = null;
}

async function tryRefreshLeaseAfterTeamMutation(fetchImpl?: typeof fetch): Promise<{
  leaseRefreshed: boolean;
  leaseRefreshError?: string;
  leaseStatus?: AccountLeaseStatus;
}> {
  try {
    const leaseStatus = await refreshLeaseFromControlPlane({ fetchImpl });
    return { leaseRefreshed: true, leaseStatus };
  } catch (err: any) {
    return { leaseRefreshed: false, leaseRefreshError: String(err?.message || 'lease refresh failed') };
  }
}

export async function listAccountTeams(
  options: { fetchImpl?: typeof fetch } = {}
): Promise<Record<string, any>> {
  const { baseUrl, bearerSecret } = unwrapAccountBearer();
  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/teams`,
    { method: 'GET', headers: { authorization: `Bearer ${bearerSecret}` } },
    { fetchImpl: options.fetchImpl }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const err = new Error(String(body.error || `failed to list teams (HTTP ${res.status})`)) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }
  return body;
}

export async function createAccountTeam(
  input: { name: string; description?: string; primaryDeviceId?: string },
  options: { fetchImpl?: typeof fetch } = {}
): Promise<Record<string, any>> {
  const { baseUrl, bearerSecret } = unwrapAccountBearer();
  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/teams`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${bearerSecret}` },
      body: JSON.stringify(input || {})
    },
    { fetchImpl: options.fetchImpl, retryOn5xx: false }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const err = new Error(String(body.error || `failed to create team (HTTP ${res.status})`)) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }
  const sync = await tryRefreshLeaseAfterTeamMutation(options.fetchImpl);
  return { ...body, ...sync };
}

export async function updateAccountTeam(
  teamId: string,
  patch: { name?: string; description?: string | null; primaryDeviceId?: string | null; rotateParentKey?: boolean; revokeSubKeys?: boolean },
  options: { fetchImpl?: typeof fetch } = {}
): Promise<Record<string, any>> {
  const cleanTeamId = String(teamId || '').trim();
  if (!SAFE_TEAM_RESOURCE_ID_RE.test(cleanTeamId)) {
    const err = new Error('invalid teamId') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  const { baseUrl, bearerSecret } = unwrapAccountBearer();
  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/teams/${encodeURIComponent(cleanTeamId)}`,
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${bearerSecret}` },
      body: JSON.stringify(patch || {})
    },
    { fetchImpl: options.fetchImpl, retryOn5xx: false }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const err = new Error(String(body.error || `failed to update team (HTTP ${res.status})`)) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }
  const sync = await tryRefreshLeaseAfterTeamMutation(options.fetchImpl);
  return { ...body, ...sync };
}

export async function revokeAccountTeam(
  teamId: string,
  options: { fetchImpl?: typeof fetch } = {}
): Promise<Record<string, any>> {
  const cleanTeamId = String(teamId || '').trim();
  if (!SAFE_TEAM_RESOURCE_ID_RE.test(cleanTeamId)) {
    const err = new Error('invalid teamId') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  const { baseUrl, bearerSecret } = unwrapAccountBearer();
  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/teams/${encodeURIComponent(cleanTeamId)}`,
    { method: 'DELETE', headers: { authorization: `Bearer ${bearerSecret}` } },
    { fetchImpl: options.fetchImpl }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const err = new Error(String(body.error || `failed to revoke team (HTTP ${res.status})`)) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }
  const sync = await tryRefreshLeaseAfterTeamMutation(options.fetchImpl);
  return { ...body, ...sync };
}

export async function mintAccountTeamSubKey(
  teamId: string,
  input: { label: string; roleTag?: string; expiresAt?: string },
  options: { fetchImpl?: typeof fetch } = {}
): Promise<Record<string, any>> {
  const cleanTeamId = String(teamId || '').trim();
  if (!SAFE_TEAM_RESOURCE_ID_RE.test(cleanTeamId)) {
    const err = new Error('invalid teamId') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  const { baseUrl, bearerSecret } = unwrapAccountBearer();
  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/teams/${encodeURIComponent(cleanTeamId)}/sub-keys`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${bearerSecret}` },
      body: JSON.stringify(input || {})
    },
    { fetchImpl: options.fetchImpl, retryOn5xx: false }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const err = new Error(String(body.error || `failed to mint scoped sub-key (HTTP ${res.status})`)) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }
  const sync = await tryRefreshLeaseAfterTeamMutation(options.fetchImpl);
  return { ...body, ...sync };
}

export async function updateAccountTeamSubKey(
  teamId: string,
  keyId: string,
  patch: { label?: string; roleTag?: string; expiresAt?: string | null; rotateKey?: boolean },
  options: { fetchImpl?: typeof fetch } = {}
): Promise<Record<string, any>> {
  const cleanTeamId = String(teamId || '').trim();
  const cleanKeyId = String(keyId || '').trim();
  if (!SAFE_TEAM_RESOURCE_ID_RE.test(cleanTeamId) || !SAFE_TEAM_RESOURCE_ID_RE.test(cleanKeyId)) {
    const err = new Error('invalid teamId or keyId') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  const { baseUrl, bearerSecret } = unwrapAccountBearer();
  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/teams/${encodeURIComponent(cleanTeamId)}/sub-keys/${encodeURIComponent(cleanKeyId)}`,
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${bearerSecret}` },
      body: JSON.stringify(patch || {})
    },
    { fetchImpl: options.fetchImpl, retryOn5xx: false }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const err = new Error(String(body.error || `failed to update scoped sub-key (HTTP ${res.status})`)) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }
  const sync = await tryRefreshLeaseAfterTeamMutation(options.fetchImpl);
  return { ...body, ...sync };
}

export async function revokeAccountTeamSubKey(
  teamId: string,
  keyId: string,
  options: { fetchImpl?: typeof fetch } = {}
): Promise<Record<string, any>> {
  const cleanTeamId = String(teamId || '').trim();
  const cleanKeyId = String(keyId || '').trim();
  if (!SAFE_TEAM_RESOURCE_ID_RE.test(cleanTeamId) || !SAFE_TEAM_RESOURCE_ID_RE.test(cleanKeyId)) {
    const err = new Error('invalid teamId or keyId') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  const { baseUrl, bearerSecret } = unwrapAccountBearer();
  const res = await controlPlaneFetch(
    `${baseUrl}/api/v1/teams/${encodeURIComponent(cleanTeamId)}/sub-keys/${encodeURIComponent(cleanKeyId)}`,
    { method: 'DELETE', headers: { authorization: `Bearer ${bearerSecret}` } },
    { fetchImpl: options.fetchImpl }
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const err = new Error(String(body.error || `failed to revoke scoped sub-key (HTTP ${res.status})`)) as Error & { status?: number; code?: string };
    err.status = res.status;
    if (body.code) err.code = String(body.code);
    throw err;
  }
  const sync = await tryRefreshLeaseAfterTeamMutation(options.fetchImpl);
  return { ...body, ...sync };
}
