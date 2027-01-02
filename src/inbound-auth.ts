/**
 * inbound-auth.ts — transport-based inbound access control (2026-11-25).
 *
 * The router was built loopback-only: every local tool (desktop app, VS Code,
 * Claude Code, the real `ollama` CLI) talks to 127.0.0.1 and needs no auth.
 * When the operator exposes the router through a Cloudflare Tunnel (or binds it
 * past loopback), requests arrive that no longer deserve local trust:
 *
 *   - a tunneled request always carries `cf-connecting-ip` (Cloudflare sets it;
 *     cloudflared connects from 127.0.0.1, so the socket address alone is not
 *     enough to distinguish it from a local client);
 *   - a direct non-loopback connection has a non-loopback socket address.
 *
 * Rules, deterministic in code:
 *   1. LOOPBACK requests (no `cf-connecting-ip`, loopback socket) are never
 *      gated — the desktop app and local tools keep working with zero config.
 *   2. PUBLIC requests may ONLY reach the inference allowlist below, and only
 *      with a valid access key (timing-safe compare). Wrong/missing → 401,
 *      nothing configured → 503 (fail closed, never open).
 *   3. EVERYTHING ELSE (dashboard `/config*`, admin `/api/router-settings`,
 *      `/api/config/*`, provider key resolution, sync, logs, any future route)
 *      from a public request → 403 `local access only`, regardless of key.
 *
 * The same evaluator also guards the `/v1/responses` WebSocket upgrade in
 * src/index.ts, which never passes through Express middleware.
 *
 * CORS note: the previous `app.use(cors())` wildcard (`Access-Control-Allow-Origin: *`)
 * let any webpage read loopback admin JSON from the operator's own browser.
 * `inboundCors` replaces it: public responses carry NO CORS headers at all
 * (server-side AI clients never needed them), loopback responses reflect the
 * origin only when it is one of the router's own loopback origins, and
 * credentials are never allowed.
 *
 * Spoofing analysis: `cf-connecting-ip` can be set by a local client, but that
 * only *restricts* the spoofer (loopback → public classification can never
 * unlock anything). A public client cannot remove the header (Cloudflare always
 * sets it) and cannot present a loopback socket address. X-Forwarded-For and
 * friends are deliberately NOT consulted — they are trivially spoofable.
 *
 * The access key itself never appears in this file, in logs, or in any response
 * body; it arrives at runtime via `LOCAL_ROUTER_ACCESS_KEY` or the pqc-secrets
 * vault (see `noteVaultAccessKey`, fed from the bundle sync in src/index.ts).
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import {
  bridgeKeyFingerprint,
  bridgeKeyHash,
  evaluateAccountLeaseStatus,
  maybeRefreshLeaseForUnknownScopedKey,
  type ScopedInferenceKeyEntry
} from './pqc-entitlement';

/** env var / vault name that carries the inbound access key at runtime. */
export const ACCESS_KEY_ENV_VAR = 'LOCAL_ROUTER_ACCESS_KEY';

export interface VerifiedKeyAttribution {
  scope: 'team' | 'subkey' | 'account' | 'device';
  teamId?: string;
  teamName?: string;
  teamSlug?: string;
  parentKeyPrefix?: string;
  subKeyId?: string;
  subKeyLabel?: string;
  roleTag?: string;
  keyPrefix?: string;
}

export type InboundVerdict =
  | { allow: true; attribution?: VerifiedKeyAttribution }
  | { allow: false; status: 401 | 403 | 503; body: string; maybeUnknownScopedKey?: boolean };

/** Fixed rejection bodies — never echo the presented credential. */
const BODY_INVALID_KEY = 'invalid or missing access key';
const BODY_LOCAL_ONLY = 'local access only';
const BODY_NOT_CONFIGURED = 'access key not configured';
const BODY_DISALLOWED_HOST = 'disallowed host header';
const BODY_CROSS_ORIGIN_BLOCKED = 'cross-origin request blocked';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function configuredExtraLoopbackHosts(): Set<string> {
  const raw = String(process.env.LOCAL_ROUTER_ALLOWED_HOSTS || '').trim();
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean)
  );
}

/**
 * Validate the HTTP `Host` header for loopback requests to prevent DNS
 * rebinding attacks (e.g., an attacker domain resolving to 127.0.0.1 and
 * calling loopback admin routes from a browser tab).
 *
 * Empty/absent Host (HTTP/1.0 or unit test stubs) returns true; any present
 * Host header must resolve to localhost, ::1, 127.0.0.0/8, or an operator-
 * allowlisted host in LOCAL_ROUTER_ALLOWED_HOSTS.
 */
export function isAllowedLoopbackHost(rawHost: unknown): boolean {
  if (typeof rawHost !== 'string' || !rawHost.trim()) return true;
  const trimmed = rawHost.trim().toLowerCase();
  let hostname = '';
  if (trimmed.startsWith('[')) {
    const match = /^\[([^\]]+)\](?::(\d{1,5}))?$/.exec(trimmed);
    if (!match) return false;
    hostname = match[1];
  } else {
    const match = /^([^:\s/@]+)(?::(\d{1,5}))?$/.exec(trimmed);
    if (!match) return false;
    hostname = match[1];
  }
  if (!hostname) return false;
  if (hostname === 'localhost' || hostname === '::1') return true;
  if (/^127(?:\.\d{1,3}){3}$/.test(hostname)) {
    return hostname.split('.').every((octet) => {
      const n = Number(octet);
      return Number.isInteger(n) && n >= 0 && n <= 255;
    });
  }
  return configuredExtraLoopbackHosts().has(hostname);
}

/**
 * Addresses that can only originate on this machine. `::ffff:` is stripped
 * first so IPv4-mapped IPv6 forms classify correctly, and the whole 127.0.0.0/8
 * block counts as loopback (a remote host cannot source it; routers drop it).
 */
const LOOPBACK_ADDRESSES = new Set(['::1', '127.0.0.1']);

function normalizeRemoteAddress(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase().replace(/^::ffff:/, '');
}

export function isLoopbackAddress(raw: unknown): boolean {
  const addr = normalizeRemoteAddress(raw);
  if (!addr) return false;
  return addr.startsWith('127.') || LOOPBACK_ADDRESSES.has(addr);
}

/**
 * Classify by transport. `cf-connecting-ip` presence wins because a tunneled
 * request looks exactly like a loopback one at the socket layer (cloudflared
 * dials 127.0.0.1).
 */
export function classifyRequest(req: Request): 'loopback' | 'public' {
  if (req?.headers?.['cf-connecting-ip']) return 'public';
  return isLoopbackAddress(req?.socket?.remoteAddress) ? 'loopback' : 'public';
}

/**
 * The only paths a public (tunneled / non-loopback) client may reach, and even
 * then only with a valid access key. Adding an entry here is a deliberate
 * decision: an entry is reachable by anyone on the internet who has the key.
 *
 * Matching is exact or `entry + '/'` prefix, so `/api/chatty` never sneaks
 * through the `/api/chat` entry and `/v1x` never sneaks through `/v1`.
 */
export const INFERENCE_PATH_ALLOWLIST: readonly string[] = [
  // OpenAI/Anthropic/agent-harness client surface: /v1/chat/completions,
  // /v1/completions, /v1/embeddings, /v1/models, /v1/messages, /v1/responses,
  // /v1/decisions — the documented remote-client API.
  '/v1',
  // Ollama-native clients (the real `ollama` CLI, Ollama SDKs) hit these:
  '/api/chat',       // ollama chat inference
  '/api/generate',   // ollama generate inference
  '/api/tags',       // ollama model listing
  '/api/show',       // ollama model details (also /api/show/:model)
  '/api/ps',         // ollama running-model status
  '/api/embed',      // ollama embeddings
  '/api/embeddings', // legacy ollama embeddings shape
  '/api/version'     // ollama version handshake (client compatibility checks)
];

/**
 * Path shapes a public client never legitimately sends. The allowlist matches
 * the raw (undecoded, unnormalized) path, and Express does not normalize
 * either — so without this check `/v1/../api/router-settings` or
 * `/v1/%2e%2e/api/router-settings` would satisfy the `/v1` entry. No route
 * resolves to the admin surface from those strings today (and Cloudflare
 * normalizes dot segments at the edge), but the gate must not depend on
 * either fact. Defense in depth: any dot-segment, empty segment, backslash,
 * NUL, or percent-encoded `.`, `/`, `\`, NUL → rejected before the allowlist.
 */
export function isSuspiciousPath(rawPath: unknown): boolean {
  const pathname = String(rawPath ?? '').split('?')[0];
  if (pathname.includes('\\') || pathname.includes('\0')) return true;
  if (/%(2e|2f|5c|00)/i.test(pathname)) return true;
  if (pathname.includes('//')) return true;
  return pathname.split('/').some((segment) => segment === '.' || segment === '..');
}

export function isInferenceAllowlistPath(rawPath: unknown): boolean {
  if (isSuspiciousPath(rawPath)) return false;
  const pathname = String(rawPath ?? '').split('?')[0];
  for (const entry of INFERENCE_PATH_ALLOWLIST) {
    if (pathname === entry || pathname.startsWith(`${entry}/`)) return true;
  }
  return false;
}

/**
 * Timing-safe credential compare. Both sides are hashed to fixed-length
 * digests first: timingSafeEqual throws on length mismatch, and hashing hides
 * the key's length from a probing client.
 */
export function timingSafeKeyMatch(presented: unknown, configured: unknown): boolean {
  const a = typeof presented === 'string' ? presented.trim() : '';
  const b = typeof configured === 'string' ? configured.trim() : '';
  if (!a || !b) return false;
  const digestA = createHash('sha256').update(a, 'utf8').digest();
  const digestB = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(digestA, digestB);
}

/**
 * Access key slots in descending precedence:
 *   1. `process.env[ACCESS_KEY_ENV_VAR]` (`env`) — explicit override always wins.
 *   2. `vaultAccessKey` (`pqc-vault`) — synced from an operator's `pqc-secrets` bundle.
 *   3. `machineAccessKey` (`machine-pqc`) — derived internally per machine from
 *      `device-pqc-identity.json` (ML-KEM-768 + SHA3-256) so new users need zero
 *      external `pqc-secrets` setup.
 */
let vaultAccessKey: string | null = null;
let machineAccessKey: string | null = null;

export type AccessKeySource = 'env' | 'pqc-vault' | 'machine-pqc' | 'none';

export function noteVaultAccessKey(value: unknown): void {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  vaultAccessKey = trimmed ? trimmed : null;
}

export function noteMachineAccessKey(value: unknown): void {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  machineAccessKey = trimmed ? trimmed : null;
}

export function getConfiguredAccessKeySource(): AccessKeySource {
  if ((process.env[ACCESS_KEY_ENV_VAR] ?? '').trim()) return 'env';
  if (vaultAccessKey) return 'pqc-vault';
  if (machineAccessKey) return 'machine-pqc';
  return 'none';
}

export function getConfiguredAccessKey(): string | null {
  const envValue = (process.env[ACCESS_KEY_ENV_VAR] ?? '').trim();
  if (envValue) return envValue;
  if (vaultAccessKey) return vaultAccessKey;
  return machineAccessKey;
}

export function getConfiguredAccessKeyFingerprint(): string | null {
  const key = getConfiguredAccessKey();
  return key ? bridgeKeyFingerprint(key) : null;
}

/**
 * Credentials a client may present: `Authorization: Bearer <key>` (OpenAI-style)
 * or `x-api-key: <key>` (Anthropic-style). Both candidates are checked; any
 * match authorizes. Non-Bearer Authorization values yield no candidate rather
 * than leaking into the compare.
 */
function presentedAccessKey(req: Request): string[] {
  const candidates: string[] = [];
  const auth = req?.headers?.['authorization'];
  if (typeof auth === 'string' && auth.trim()) {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match) candidates.push(match[1].trim());
  }
  const xApiKey = req?.headers?.['x-api-key'];
  if (typeof xApiKey === 'string' && xApiKey.trim()) {
    candidates.push(xApiKey.trim());
  }
  return candidates;
}

function matchScopedKeyFromLease(
  candidate: string,
  scopedKeys: readonly ScopedInferenceKeyEntry[],
  now: Date = new Date()
): { matched: true; expired: boolean; entry: ScopedInferenceKeyEntry } | null {
  if (!scopedKeys || scopedKeys.length === 0) return null;
  const candidateHash = bridgeKeyHash(candidate);
  if (!candidateHash) return null;
  for (const entry of scopedKeys) {
    if (timingSafeKeyMatch(candidateHash, entry.keyHash)) {
      let expired = false;
      if (entry.expiresAt) {
        const expMs = Date.parse(entry.expiresAt);
        if (Number.isFinite(expMs) && expMs <= now.getTime()) expired = true;
      }
      return { matched: true, expired, entry };
    }
  }
  return null;
}

function toVerifiedAttribution(entry: ScopedInferenceKeyEntry): VerifiedKeyAttribution {
  return {
    scope: entry.scope,
    teamId: entry.teamId,
    teamName: entry.teamName,
    teamSlug: entry.teamSlug,
    parentKeyPrefix: entry.parentKeyPrefix,
    keyPrefix: entry.keyPrefix,
    ...(entry.keyId ? { subKeyId: entry.keyId } : {}),
    ...(entry.label ? { subKeyLabel: entry.label } : {}),
    ...(entry.roleTag ? { roleTag: entry.roleTag } : {})
  };
}

/**
 * Cryptographically verify a presented `lrk_tm_` / `lrk_sk_` key against this
 * machine's offline-verified ML-DSA-65 signed account lease. Never trusts
 * client-supplied `x-lr-*` headers. Works on both loopback (for local multi-agent
 * Pro tracking) and public tunnel traffic.
 */
export function resolvePresentedScopedKeyAttribution(
  req: Request,
  now: Date = new Date()
): VerifiedKeyAttribution | null {
  // Zero-interference guarantee: normal loopback requests that do not present
  // a team (`lrk_tm_`) or scoped sub-key (`lrk_sk_`) never read lease files or
  // execute ML-DSA-65 verification on the local inference hot path.
  const scopedCandidates = presentedAccessKey(req).filter((c) => /^lrk_(?:tm|sk)_/i.test(c));
  if (scopedCandidates.length === 0) return null;
  const leaseStatus = evaluateAccountLeaseStatus(now);
  if (!leaseStatus.valid || leaseStatus.scopedInferenceKeys.length === 0) return null;
  for (const candidate of scopedCandidates) {
    const match = matchScopedKeyFromLease(candidate, leaseStatus.scopedInferenceKeys, now);
    if (match && !match.expired) {
      return toVerifiedAttribution(match.entry);
    }
  }
  return null;
}

/** Read the cryptographically verified key attribution attached by `inboundAccessControl`. */
export function getRequestKeyAttribution(req: Request): VerifiedKeyAttribution | null {
  const attached = (req as { lrKeyAttribution?: VerifiedKeyAttribution | null })?.lrKeyAttribution;
  if (attached) return attached;
  return resolvePresentedScopedKeyAttribution(req);
}

/**
 * Pure gate decision. Loopback always passes (and attaches verified scoped-key
 * attribution if a local agent presented a valid `lrk_tm_`/`lrk_sk_` key).
 * Public requests: unknown paths are 403 before the key is even considered;
 * inference paths then require one of:
 *   - a configured access key (`env` > `pqc-vault` > `machine-pqc`) matched via
 *     timing-safe compare, OR
 *   - the account-level `lrk_` inference key whose SHA3-256 hash
 *     (`accountInferenceKeyHash`) is embedded in this machine's verified
 *     ML-DSA-65 signed account lease (requires valid `remoteBridgeEntitled`), OR
 *   - an active, non-expired Team parent key (`lrk_tm_`) or scoped employee/agent
 *     sub-key (`lrk_sk_`) whose SHA3-256 hash is embedded in the verified
 *     ML-DSA-65 signed account lease (`scopedInferenceKeys`).
 * When nothing is configured, fail closed with 503.
 */
export function evaluateInboundAccess(req: Request, now: Date = new Date()): InboundVerdict {
  if (classifyRequest(req) === 'loopback') {
    const hostHeader = req?.headers?.host;
    if (typeof hostHeader === 'string' && hostHeader.trim() && !isAllowedLoopbackHost(hostHeader)) {
      return { allow: false, status: 403, body: BODY_DISALLOWED_HOST };
    }
    const attr = resolvePresentedScopedKeyAttribution(req, now);
    return attr ? { allow: true, attribution: attr } : { allow: true };
  }
  const rawPath = (req as { path?: unknown; url?: unknown }).path
    ?? (req as { url?: unknown }).url
    ?? '';
  if (!isInferenceAllowlistPath(rawPath)) {
    return { allow: false, status: 403, body: BODY_LOCAL_ONLY };
  }
  const configured = getConfiguredAccessKey();
  const leaseStatus = evaluateAccountLeaseStatus(now);
  const trustedAccountKeyHash = leaseStatus.valid ? leaseStatus.accountInferenceKeyHash : null;
  const scopedKeys = leaseStatus.valid ? leaseStatus.scopedInferenceKeys : [];
  if (!configured && !trustedAccountKeyHash && scopedKeys.length === 0) {
    return { allow: false, status: 503, body: BODY_NOT_CONFIGURED };
  }
  const candidates = presentedAccessKey(req);
  for (const candidate of candidates) {
    if (configured && timingSafeKeyMatch(candidate, configured)) {
      if ((leaseStatus.requireLease || leaseStatus.paired) && !leaseStatus.remoteBridgeEntitled) {
        const reason = leaseStatus.reason || (leaseStatus.valid ? 'remote_bridge_not_entitled' : 'lease_invalid');
        return {
          allow: false,
          status: 403,
          body: `valid PQC-bound account lease required for remote bridge (${reason})`
        };
      }
      return { allow: true };
    }
    if (trustedAccountKeyHash && timingSafeKeyMatch(bridgeKeyHash(candidate), trustedAccountKeyHash)) {
      if (!leaseStatus.remoteBridgeEntitled) {
        const reason = leaseStatus.reason || 'remote_bridge_not_entitled';
        return {
          allow: false,
          status: 403,
          body: `valid PQC-bound account lease required for remote bridge (${reason})`
        };
      }
      return { allow: true };
    }
    const scopedMatch = matchScopedKeyFromLease(candidate, scopedKeys, now);
    if (scopedMatch) {
      if (scopedMatch.expired) {
        return { allow: false, status: 401, body: 'scoped API key has expired' };
      }
      if (!leaseStatus.remoteBridgeEntitled) {
        const reason = leaseStatus.reason || 'remote_bridge_not_entitled';
        return {
          allow: false,
          status: 403,
          body: `valid PQC-bound account lease required for remote bridge (${reason})`
        };
      }
      return { allow: true, attribution: toVerifiedAttribution(scopedMatch.entry) };
    }
  }
  const presentedLooksScoped = leaseStatus.paired
    && candidates.some((c) => /^lrk_(?:tm|sk)_[0-9a-f]{32,}$/i.test(c));
  return {
    allow: false,
    status: 401,
    body: BODY_INVALID_KEY,
    ...(presentedLooksScoped ? { maybeUnknownScopedKey: true } : {})
  };
}

function logRejection(req: Request, status: number): void {
  // One sanitized line: method + truncated path only. Never headers, never keys.
  const rawPath = String((req as { path?: unknown; url?: unknown }).path ?? (req as { url?: unknown }).url ?? '');
  console.log(`[inbound-auth] rejected public ${req.method} ${rawPath.slice(0, 120)} -> ${status}`);
}

/** Early Express gate: every route sits below this in src/index.ts. */
export const inboundAccessControl: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  const verdict = evaluateInboundAccess(req);
  if (verdict.allow) {
    if (verdict.attribution) {
      (req as { lrKeyAttribution?: VerifiedKeyAttribution }).lrKeyAttribution = verdict.attribution;
    }
    next();
    return;
  }
  if (verdict.maybeUnknownScopedKey) {
    void maybeRefreshLeaseForUnknownScopedKey()
      .then((refreshed) => {
        if (refreshed) {
          const retry = evaluateInboundAccess(req);
          if (retry.allow) {
            if (retry.attribution) {
              (req as { lrKeyAttribution?: VerifiedKeyAttribution }).lrKeyAttribution = retry.attribution;
            }
            next();
            return;
          }
          logRejection(req, retry.status);
          res.setHeader('Cache-Control', 'no-store');
          res.status(retry.status).json({ error: retry.body });
          return;
        }
        logRejection(req, verdict.status);
        res.setHeader('Cache-Control', 'no-store');
        res.status(verdict.status).json({ error: verdict.body });
      })
      .catch(() => {
        logRejection(req, verdict.status);
        res.setHeader('Cache-Control', 'no-store');
        res.status(verdict.status).json({ error: verdict.body });
      });
    return;
  }
  logRejection(req, verdict.status);
  res.setHeader('Cache-Control', 'no-store');
  res.status(verdict.status).json({ error: verdict.body });
};

/**
 * Loopback origins the dashboard may be browsed from. The desktop app's
 * devUrl is the router's own `/config` origin (src-tauri/tauri.conf.json), so
 * the allowlist is exactly the router's own loopback HTTP origins for the
 * effective PORT — nothing else is ever reflected.
 */
export function effectiveRouterPort(): number {
  const parsed = Number.parseInt(process.env.PORT || '11434', 10);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : 11434;
}

export function loopbackAllowedOrigins(port: number = effectiveRouterPort()): string[] {
  return [
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    `http://[::1]:${port}`
  ];
}

const PREFLIGHT_ALLOWED_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
// Headers real clients send: OpenAI SDKs (authorization, content-type),
// Anthropic SDKs (x-api-key, anthropic-version), and generic tools.
const PREFLIGHT_ALLOWED_HEADERS = 'Authorization, Content-Type, X-Api-Key, Anthropic-Version, Accept';

/**
 * CORS + loopback CSRF / DNS-rebinding policy (replaces wildcard `cors()`):
 *   - PUBLIC responses: no CORS headers at all.
 *   - LOOPBACK responses:
 *       1. Reject disallowed `Host` headers (DNS rebinding) with 403.
 *       2. Reject cross-origin state-changing requests (`POST`/`PUT`/`PATCH`/
 *          `DELETE`) with an untrusted `Origin` (including `Origin: null`) or
 *          `Sec-Fetch-Site: cross-site` with 403 before route handlers run.
 *       3. Always emit `Vary: Origin`, reflect ACAO only when allowlisted,
 *          never allow credentials, and answer preflight OPTIONS directly (204).
 */
export const inboundCors: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  if (classifyRequest(req) === 'public') {
    next();
    return;
  }
  const hostHeader = req?.headers?.host;
  if (typeof hostHeader === 'string' && hostHeader.trim() && !isAllowedLoopbackHost(hostHeader)) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(403).json({ error: BODY_DISALLOWED_HOST });
    return;
  }
  const method = String(req.method || '').toUpperCase();
  const isStateChanging = STATE_CHANGING_METHODS.has(method);
  const origin = req?.headers?.origin;
  const secFetchSite = typeof req?.headers?.['sec-fetch-site'] === 'string'
    ? req.headers['sec-fetch-site'].trim().toLowerCase()
    : '';
  const isPreflight = method === 'OPTIONS'
    && typeof req?.headers?.['access-control-request-method'] === 'string';
  res.setHeader('Vary', 'Origin');
  if (isStateChanging && secFetchSite === 'cross-site') {
    res.setHeader('Cache-Control', 'no-store');
    res.status(403).json({ error: BODY_CROSS_ORIGIN_BLOCKED });
    return;
  }
  if (typeof origin !== 'string' || !origin) {
    // Same-origin dashboard requests and non-browser clients: no CORS needed.
    next();
    return;
  }
  if (!loopbackAllowedOrigins().includes(origin)) {
    // Unknown origin (including `Origin: null`): never reflect ACAO.
    if (isPreflight) {
      res.status(204).end();
      return;
    }
    if (isStateChanging) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).json({ error: BODY_CROSS_ORIGIN_BLOCKED });
      return;
    }
    next();
    return;
  }
  res.setHeader('Access-Control-Allow-Origin', origin);
  if (isPreflight) {
    res.setHeader('Access-Control-Allow-Methods', PREFLIGHT_ALLOWED_METHODS);
    res.setHeader('Access-Control-Allow-Headers', PREFLIGHT_ALLOWED_HEADERS);
    res.setHeader('Access-Control-Max-Age', '600');
    res.status(204).end();
    return;
  }
  next();
};

/**
 * Raw HTTP/1.1 response for a rejected WebSocket upgrade (those bypass Express
 * entirely). Used by handleHttpUpgrade in src/index.ts.
 */
export function inboundUpgradeRejectionResponse(status: 401 | 403 | 503, body: string): string {
  const reason = status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : 'Service Unavailable';
  const payload = JSON.stringify({ error: body });
  return [
    `HTTP/1.1 ${status} ${reason}`,
    'Content-Type: application/json',
    'Cache-Control: no-store',
    'Connection: close',
    `Content-Length: ${Buffer.byteLength(payload, 'utf8')}`,
    '',
    '',
    payload
  ].join('\r\n');
}
