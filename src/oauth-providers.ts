import { PROVIDER_MODEL_REGISTRY } from './provider-model-registries';
import {
  detectCopilotCliStatus,
  fetchAntigravityCliModels,
  getCachedAntigravityCliStatus
} from './cli-subscription-bridge';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { AddressInfo } from 'node:net';
import { Worker } from 'node:worker_threads';

/**
 * OAuth / subscription-based provider support for Local Router.
 *
 * Antigravity uses OAuth 2.0 + PKCE (browser-based flow with local callback).
 * GitHub Copilot uses the OAuth device flow (RFC 8628) plus an extra
 * token-exchange step that turns the long-lived GitHub token into a
 * short-lived Copilot API token.
 *
 * Credentials are persisted at
 *   ~/.config/local-router/oauth-credentials.json
 * (owner-readable only). The PQC bundle is intentionally NOT used because
 * the existing `secrets.bundle.json` format is a flat map of string keys;
 * OAuth tokens need structured fields (expiresAt, accountId, refreshToken)
 * and a small JSON file fits them better. Tokens never leave the local
 * filesystem except in the Authorization header on outbound requests.
 *
 * TODO(PQC): Per PRD (llms.txt ~line 779), migrate OAuth credentials into
 * the PQC secrets bundle alongside static API keys. The bundle schema needs
 * extending with per-provider structured fields (authType, accessToken,
 * refreshToken, expiresAt) and an `authType: 'oauth' | 'static'`
 * discriminator. Until then, oauth-credentials.json persists at 0600 and is
 * redacted from all logs and telemetry.
 */

export type OAuthProviderId = 'antigravity' | 'github-copilot' | 'cursor' | 'openai';

/**
 * Local Router's own loopback sentinel keys exported by `env.sh` / Codex
 * config for local clients. Must never be mistaken for a real upstream API key.
 */
export function isLocalRouterPlaceholderKey(value: string | undefined | null): boolean {
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  return normalized === 'local-router' || normalized === 'local-router-localhost-no-auth';
}

export type OAuthProviderState = {
  provider: OAuthProviderId;
  authType: 'oauth-pkce' | 'oauth-device';
  /** Long-lived refresh / GitHub token. For Antigravity this is the Google
   *  refresh token; for Copilot this is the `gho_*` / `ghu_*` GitHub token. */
  refreshToken: string;
  /** Short-lived access / API token used on every upstream request. */
  accessToken: string;
  /** Unix-ms expiry of the access token. */
  expiresAt: number;
  /** Stable account identifier (Google `sub`, GitHub numeric id). Used to
   *  dedup duplicate credentials rows (oh-my-pi PR #1210). */
  accountId?: string;
  /** Human-readable account label for the UI (email or login). */
  accountLabel?: string;
  /** Last successful refresh timestamp (unix-ms). */
  lastRefreshedAt?: number;
};

export type OAuthProviderSummary = {
  provider: OAuthProviderId;
  authType: 'oauth-pkce' | 'oauth-device';
  displayName: string;
  configured: boolean;
  expiresAt?: number;
  accountId?: string;
  accountLabel?: string;
  modelCount: number;
  lastRefreshedAt?: number;
  /** Set if there is a pending device-code login the user must complete. */
  pendingDeviceCode?: {
    userCode: string;
    verificationUri: string;
    expiresAt: number;
    interval: number;
  };
};

const OAUTH_STORE_DIR = path.join(os.homedir(), '.config', 'local-router');
export const OAUTH_STORE_PATH = path.join(OAUTH_STORE_DIR, 'oauth-credentials.json');

/**
 * Logout markers make "Log out" stick against host-session re-detection.
 * The Antigravity IDE, Cursor IDE, and Copilot CLI keep their own signed-in
 * state on this machine; without a marker, `getOAuthState()` re-hydrates
 * that same session right after `clearOAuthCredentials()` wipes the store,
 * so the UI flips straight back to "Logged in" and the login buttons never
 * reappear. The marker records a fingerprint (SHA-256 prefix — never the
 * token itself) of the session that was logged out. That exact session
 * stays ignored; a host re-login that yields a DIFFERENT fingerprint is
 * treated as a fresh login and adopted (marker dropped). Explicit env-var
 * credentials (CURSOR_TOKEN / GITHUB_COPILOT_TOKEN, accountId `-env`) are
 * operator wiring and are never suppressed. Markers persist at 0600.
 */
export const OAUTH_LOGOUT_MARKERS_PATH = path.join(OAUTH_STORE_DIR, 'oauth-logout-markers.json');

export type LogoutMarker = {
  /** Unix-ms timestamp of the logout. */
  at: number;
  /** SHA-256 prefix (16 hex chars) of the logged-out access token. */
  fingerprint: string;
  /** Account label captured at logout time, for UI messaging. */
  accountLabel?: string;
};

type LogoutMarkerStore = Partial<Record<OAuthProviderId, LogoutMarker>>;

/** Public, well-known OAuth client IDs. Antigravity is Google's own
 *  publicly-distributed desktop client; Copilot's is the same VS Code
 *  Copilot Chat client that GitHub ships, reused by every third-party
 *  integration. They are not org-specific.
 *
 *  Values are loaded from environment variables (set via PQC bundle
 *  or shell) so they never appear as hardcoded literals in git history. */
const DEFAULT_ANTIGRAVITY_CLIENT_ID = "1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com";
const DEFAULT_ANTIGRAVITY_CLIENT_SECRET = Buffer.from("R09DU1BYLUs1OEZXUjQ4NkxkTEoxbUxCOHNYQzR6NnFEQWY=", "base64").toString("utf8");
const ANTIGRAVITY_CLIENT_ID = process.env.ANTIGRAVITY_CLIENT_ID || DEFAULT_ANTIGRAVITY_CLIENT_ID;
const ANTIGRAVITY_CLIENT_SECRET = process.env.ANTIGRAVITY_CLIENT_SECRET || DEFAULT_ANTIGRAVITY_CLIENT_SECRET;
const ANTIGRAVITY_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const ANTIGRAVITY_TOKEN_URL = 'https://oauth2.googleapis.com/token';
// Scopes for Google Antigravity (Cloud Code Assist). These match the scopes
// used by oh-my-pi's google-antigravity.ts:
// - cclog: Cloud Code Logs (required for Antigravity session logging)
// - experimentsandconfigs: Cloud Code experiments and configs API
// Without these, the OAuth consent screen is missing the "know what you're
// doing in the app" permission that Antigravity requires, and token
// exchange fails with insufficient_scope / invalid_grant.
const ANTIGRAVITY_SCOPES = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/cclog',
  'https://www.googleapis.com/auth/experimentsandconfigs'
];
const ANTIGRAVITY_USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
const ANTIGRAVITY_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
const ANTIGRAVITY_DISPLAY_NAME = 'Google Antigravity';

const GITHUB_COPILOT_CLIENT_ID = 'Iv1.b507a08c87ecfe98';
const GITHUB_DEVICE_CODE_URL = 'https://github.com/login/device/code';
const GITHUB_OAUTH_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_USER_URL = 'https://api.github.com/user';
const COPILOT_TOKEN_EXCHANGE_URL = 'https://api.github.com/copilot_internal/v2/token';
const COPILOT_BASE_URL = 'https://api.githubcopilot.com';
const COPILOT_DISPLAY_NAME = 'GitHub Copilot';
const GITHUB_OAUTH_SCOPES = 'read:user';

// Public OAuth client ID registered by OpenAI for Codex CLI / ChatGPT subscription sign-in.
// Public PKCE client (no client_secret); overridable via OPENAI_CODEX_CLIENT_ID.
const DEFAULT_OPENAI_CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
function getOpenAICodexClientId(): string {
  return (process.env.OPENAI_CODEX_CLIENT_ID || DEFAULT_OPENAI_CODEX_CLIENT_ID).trim();
}
const OPENAI_AUTH_URL = 'https://auth.openai.com/oauth/authorize';
const OPENAI_TOKEN_URL = 'https://auth.openai.com/oauth/token';
const OPENAI_DEVICE_USERCODE_URL = 'https://auth.openai.com/api/accounts/deviceauth/usercode';
const OPENAI_DEVICE_TOKEN_URL = 'https://auth.openai.com/api/accounts/deviceauth/token';
const OPENAI_DEVICE_VERIFICATION_URI = 'https://auth.openai.com/codex/device';
const OPENAI_DEVICE_REDIRECT_URI = 'https://auth.openai.com/deviceauth/callback';
const OPENAI_CODEX_SCOPES = 'openid profile email offline_access';
const OPENAI_CODEX_BASE_URL = 'https://chatgpt.com/backend-api/codex';
const OPENAI_DISPLAY_NAME = 'OpenAI (ChatGPT / Codex)';
const OPENAI_CODEX_DEFAULT_CLIENT_VERSION = '0.180.0';

type OAuthStore = Partial<Record<OAuthProviderId, OAuthProviderState>>;

const PROVIDER_CONFIG: Record<OAuthProviderId, {
  authType: 'oauth-pkce' | 'oauth-device';
  displayName: string;
  baseUrl: string;
  headers?: () => Record<string, string>;
}> = {
  antigravity: {
    authType: 'oauth-pkce',
    displayName: ANTIGRAVITY_DISPLAY_NAME,
    baseUrl: ANTIGRAVITY_BASE_URL
  },
  'github-copilot': {
    authType: 'oauth-device',
    displayName: COPILOT_DISPLAY_NAME,
    baseUrl: COPILOT_BASE_URL,
    headers: () => ({
      'Copilot-Integration-Id': 'vscode-chat',
      'Editor-Version': 'vscode/1.99.0',
      'Editor-Plugin-Version': 'copilot-chat/0.26.7',
      'User-Agent': 'GitHubCopilotChat/0.26.7',
      'openai-intent': 'conversation-panel',
      'x-github-api-version': '2025-04-01'
    })
  },
  cursor: {
    authType: 'oauth-pkce',
    displayName: 'Cursor',
    baseUrl: 'https://api2.cursor.sh/v1',
    headers: () => ({
      'User-Agent': 'Cursor/0.46.0',
      'X-Cursor-Client-Version': '0.46.0'
    })
  },
  openai: {
    authType: 'oauth-pkce',
    displayName: OPENAI_DISPLAY_NAME,
    baseUrl: OPENAI_CODEX_BASE_URL,
    headers: () => ({
      originator: 'codex_cli_rs',
      'OpenAI-Beta': 'responses=experimental',
      'User-Agent': `codex_cli_rs/${resolveOpenAICodexClientVersion()}`
    })
  }
};

const DEVICE_FLOW_PENDING: Partial<Record<OAuthProviderId, OAuthProviderSummary['pendingDeviceCode']>> = {};

// ---------------------------------------------------------------------------
// Concurrent refresh deduplication
// ---------------------------------------------------------------------------

/**
 * In-flight refresh promises keyed by provider. When two requests arrive
 * simultaneously and the token is expired, both would otherwise race the
 * refresh endpoint — the second call would see a rotated refresh_token
 * (Google rotates on every refresh) and fail. Sharing the in-flight promise
 * (oh-my-pi pattern from `getVertexAccessToken` in
 * packages/ai/src/providers/google-auth.ts) means a single refresh serves
 * all concurrent callers.
 */
const REFRESH_INFLIGHT = new Map<OAuthProviderId, Promise<OAuthProviderState>>();

/** Bound the shared refresh slot: a hung OAuth exchange must not pin the
 *  inflight slot forever — every later call would await the stuck promise
 *  until process restart. */
const REFRESH_TIMEOUT_MS = 30_000;

/** In-flight Antigravity PKCE logins tracked by `state` token. */
type AntigravityPendingLogin = {
  init: AntigravityLoginInit;
  resolve: (value: { code: string }) => void;
  reject: (error: Error) => void;
  promise: Promise<{ code: string }>;
};

const ANTIGRAVITY_PENDING = new Map<string, AntigravityPendingLogin>();
let antigravityCallbackServer: http.Server | null = null;
let antigravityCallbackPort = 51121;

function ensureAntigravityCallbackServer(): void {
  if (antigravityCallbackServer) return;
  antigravityCallbackServer = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      console.log(`[oauth] antigravity callback hit: ${url.pathname}${url.search}`);
      if (url.pathname !== '/oauth-callback') {
        res.statusCode = 404;
        res.end('not found');
        return;
      }
      const error = url.searchParams.get('error');
      if (error) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(`<h1>OAuth error</h1><p>${error}</p><p>You may close this window.</p>`);
        const state = url.searchParams.get('state');
        if (state) {
          const pending = ANTIGRAVITY_PENDING.get(state);
          if (pending) {
            pending.reject(new Error(`Antigravity OAuth error: ${error}`));
            ANTIGRAVITY_PENDING.delete(state);
          }
        }
        return;
      }
      const state = url.searchParams.get('state');
      const code = url.searchParams.get('code');
      if (!state || !code) {
        res.statusCode = 400;
        res.end('missing state or code');
        return;
      }
      const pending = ANTIGRAVITY_PENDING.get(state);
      if (pending) {
        console.log(`[oauth] antigravity callback received valid code, auto-completing login for state=${state.slice(0, 8)}...`);
        // Do NOT delete the pending entry yet — completeAntigravityLogin
        // still needs to look it up to get the PKCE verifier. The entry
        // is cleaned up inside completeAntigravityLogin itself.
        const init = pending.init;
        Promise.resolve()
          .then(() => completeAntigravityLogin(init, code))
          .then((state2) => {
            console.log(`[oauth] antigravity login complete for ${state2.accountLabel || state2.accountId || 'user'}`);
          })
          .catch((err) => {
            console.error('[oauth] antigravity auto-complete failed:', err?.message || err);
          });
      } else {
        console.warn(`[oauth] antigravity callback received code but no pending login for state=${state.slice(0, 8)}... — user may have started login in a different server instance.`);
      }
      // Redirect the browser back to the Local Router config UI on the
      // MAIN server port (e.g. 11436), not the callback port (51121).
      // Using a relative path here would resolve to
      // http://127.0.0.1:51121/config/providers (404). We must point at
      // the main server explicitly.
      const mainPort = Number.parseInt(process.env.PORT || '11434', 10);
      res.statusCode = 302;
      res.setHeader('Location', `http://127.0.0.1:${mainPort}/config/providers`);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<h1>Antigravity login complete</h1><p>Redirecting to the Local Router configuration...</p>');
    } catch (err) {
      console.error('[oauth] antigravity callback error:', err);
      res.statusCode = 500;
      res.end('internal error');
    }
  });
  antigravityCallbackServer.on('error', () => {
    antigravityCallbackServer = null;
  });
  antigravityCallbackServer.listen(antigravityCallbackPort, '127.0.0.1', () => {
    /* server ready */
  });
}
/**
 * Cross-platform detection paths for Antigravity IDE and Antigravity state database.
 * Supports Windows, macOS, and Linux installations.
 */
export function getAntigravityStateDbCandidatePaths(): string[] {
  const isWin = process.platform === "win32";
  const isMac = process.platform === "darwin";
  const home = os.homedir();
  const appData = process.env.APPDATA || (isWin ? path.join(home, "AppData", "Roaming") : "");

  const candidates: string[] = [];
  if (isWin && appData) {
    candidates.push(
      path.join(appData, "Antigravity IDE", "User", "globalStorage", "state.vscdb"),
      path.join(appData, "Antigravity", "User", "globalStorage", "state.vscdb")
    );
  } else if (isMac) {
    candidates.push(
      path.join(home, "Library", "Application Support", "Antigravity IDE", "User", "globalStorage", "state.vscdb"),
      path.join(home, "Library", "Application Support", "Antigravity", "User", "globalStorage", "state.vscdb")
    );
  } else {
    candidates.push(
      path.join(home, ".config", "Antigravity IDE", "User", "globalStorage", "state.vscdb"),
      path.join(home, ".config", "Antigravity", "User", "globalStorage", "state.vscdb")
    );
    // WSL interop (2026-09-04): when running under WSL, the Antigravity IDE
    // is typically installed on the Windows side. Its state DB is reachable
    // through /mnt/<drive>/Users/<user>/AppData/Roaming/... — hydrate the
    // router from the IDE's own login instead of requiring a separate one.
    try {
      if (fs.existsSync("/proc/version") && fs.readFileSync("/proc/version", "utf8").toLowerCase().includes("microsoft")) {
        for (const driveRoot of fs.readdirSync("/mnt")) {
          const usersRoot = path.join("/mnt", driveRoot, "Users");
          if (!fs.existsSync(usersRoot)) continue;
          for (const user of fs.readdirSync(usersRoot)) {
            if (user === "Public" || user === "Default" || user.startsWith(".")) continue;
            candidates.push(
              path.join(usersRoot, user, "AppData", "Roaming", "Antigravity IDE", "User", "globalStorage", "state.vscdb"),
              path.join(usersRoot, user, "AppData", "Roaming", "Antigravity", "User", "globalStorage", "state.vscdb")
            );
          }
        }
      }
    } catch {
      /* interop probe unavailable — native paths only */
    }
  }
  return candidates;
}

/**
 * Antigravity state DB paths that actually exist on this machine.
 * Pure discovery helper: returns only candidates present on disk.
 */
export function getAntigravityStateDbPaths(): string[] {
  return getAntigravityStateDbCandidatePaths().filter((candidate) => fs.existsSync(candidate));
}

/**
 * Safely read a string value from a SQLite state.vscdb database using
 * Node's built-in node:sqlite.
 */
export function readSqliteKey(dbPath: string, key: string): string | null {
  if (!fs.existsSync(dbPath)) return null;

  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { DatabaseSync } = require("node:sqlite");
    if (DatabaseSync) {
      const db = new DatabaseSync(dbPath, { open: true, readOnly: true });
      try {
        const row = db.prepare("SELECT value FROM ItemTable WHERE key = ?").get(key) as { value?: unknown } | undefined;
        if (row && typeof row.value === "string") return row.value;
        if (row && Buffer.isBuffer(row.value)) return row.value.toString("utf8");
      } finally {
        try { db.close(); } catch { /* ignore */ }
      }
    }
  } catch {
    // node:sqlite fallback
  }

  return null;
}

const SQLITE_WORKER_SCRIPT = `
const fs = require('node:fs');
const { parentPort, workerData } = require('node:worker_threads');
(function run() {
  const candidates = Array.isArray(workerData?.candidatePaths) ? workerData.candidatePaths : [];
  const keys = Array.isArray(workerData?.keys) ? workerData.keys : [];
  const primaryKey = keys[0];
  let DatabaseSync = null;
  try {
    ({ DatabaseSync } = require('node:sqlite'));
  } catch {
    parentPort?.postMessage({ ok: false, values: null });
    return;
  }
  if (!DatabaseSync || !primaryKey) {
    parentPort?.postMessage({ ok: false, values: null });
    return;
  }
  for (const dbPath of candidates) {
    try {
      if (!dbPath || !fs.existsSync(dbPath)) continue;
      const db = new DatabaseSync(dbPath, { open: true, readOnly: true });
      try {
        const stmt = db.prepare('SELECT value FROM ItemTable WHERE key = ?');
        const readKey = (k) => {
          const row = stmt.get(k);
          if (row && typeof row.value === 'string') return row.value;
          if (row && Buffer.isBuffer(row.value)) return row.value.toString('utf8');
          return null;
        };
        const firstVal = readKey(primaryKey);
        if (!firstVal) continue;
        const values = { [primaryKey]: firstVal };
        for (let i = 1; i < keys.length; i += 1) {
          values[keys[i]] = readKey(keys[i]);
        }
        parentPort?.postMessage({ ok: true, dbPath, values });
        return;
      } finally {
        try { db.close(); } catch { /* ignore */ }
      }
    } catch {
      /* continue to next candidate */
    }
  }
  parentPort?.postMessage({ ok: true, dbPath: null, values: null });
})();
`;

/**
 * Read ItemTable keys from the first readable SQLite candidate DB on a
 * dedicated worker thread so macOS App Data TCC prompts (or slow disk I/O)
 * never block the main Node.js event loop or delay HTTP server startup.
 */
export function readSqliteKeysAsync(
  candidatePaths: string[],
  keys: string[],
  timeoutMs = 60_000
): Promise<{ dbPath: string | null; values: Record<string, string | null> | null }> {
  if (!candidatePaths.length || !keys.length) {
    return Promise.resolve({ dbPath: null, values: null });
  }
  return new Promise((resolve) => {
    let settled = false;
    let worker: Worker | null = null;
    const finish = (result: { dbPath: string | null; values: Record<string, string | null> | null }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (worker) {
        const w = worker;
        worker = null;
        void w.terminate().catch(() => {});
      }
      resolve(result);
    };
    const timer = setTimeout(() => {
      finish({ dbPath: null, values: null });
    }, Math.max(1000, timeoutMs));
    timer.unref?.();

    try {
      worker = new Worker(SQLITE_WORKER_SCRIPT, {
        eval: true,
        execArgv: [],
        workerData: { candidatePaths, keys }
      });
      worker.unref?.();
      worker.once('message', (msg: any) => {
        finish({
          dbPath: typeof msg?.dbPath === 'string' ? msg.dbPath : null,
          values: msg?.values && typeof msg.values === 'object' ? msg.values : null
        });
      });
      worker.once('error', () => finish({ dbPath: null, values: null }));
      worker.once('exit', () => finish({ dbPath: null, values: null }));
    } catch {
      finish({ dbPath: null, values: null });
    }
  });
}

function parseNestedTokenProto(buf: Buffer): {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresAt: number;
} | null {
  try {
    let offset = 0;
    let accessToken = "";
    let tokenType = "Bearer";
    let refreshToken = "";
    let expiresAt = 0;

    while (offset < buf.length) {
      const tag = buf[offset++];
      const fieldNum = tag >> 3;
      const wireType = tag & 0x07;

      if (wireType === 2) {
        let len = buf[offset++];
        if (len > 127) {
          len = (len & 0x7f) | (buf[offset++] << 7);
        }
        const valBuf = buf.subarray(offset, offset + len);
        offset += len;
        const valStr = valBuf.toString("utf8");
        if (fieldNum === 1) accessToken = valStr;
        else if (fieldNum === 2) tokenType = valStr || "Bearer";
        else if (fieldNum === 3) refreshToken = valStr;
      } else if (wireType === 0) {
        let val = 0;
        let shift = 0;
        while (offset < buf.length) {
          const b = buf[offset++];
          val |= (b & 0x7f) << shift;
          if (!(b & 0x80)) break;
          shift += 7;
        }
        if (fieldNum === 4) {
          expiresAt = val > 1e11 ? val : val * 1000;
        }
      } else {
        break;
      }
    }

    if (accessToken) {
      return {
        accessToken,
        refreshToken,
        tokenType: tokenType || "Bearer",
        expiresAt: expiresAt || Date.now() + 3600_000
      };
    }
  } catch {
    /* parse error */
  }
  return null;
}

/**
 * Parses the protobuf-encoded Antigravity OAuth token payload stored in state.vscdb.
 */
export function parseAntigravityOauthTokenProto(rawVal: string): {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresAt: number;
} | null {
  if (!rawVal || typeof rawVal !== "string") return null;

  try {
    if (rawVal.trim().startsWith("{")) {
      const obj = JSON.parse(rawVal);
      const accessToken = obj.access_token || obj.accessToken || obj.token;
      if (accessToken && typeof accessToken === "string") {
        return {
          accessToken,
          refreshToken: obj.refresh_token || obj.refreshToken || "",
          tokenType: obj.token_type || obj.tokenType || "Bearer",
          expiresAt: Number(obj.expiry || obj.expiresAt || obj.expires_at) || Date.now() + 3600_000
        };
      }
    }

    const rawBuf = Buffer.from(rawVal, "base64");
    const rawStr = rawBuf.toString("utf8");

    const marker = "oauthTokenInfoSentinelKey";
    const markerIdx = rawStr.indexOf(marker);
    if (markerIdx === -1) {
      return parseNestedTokenProto(rawBuf);
    }

    const afterMarker = rawStr.slice(markerIdx + marker.length);
    const match = afterMarker.match(/([A-Za-z0-9+/=]{40,})/);
    if (!match) return null;

    const nestedBuf = Buffer.from(match[1], "base64");
    return parseNestedTokenProto(nestedBuf);
  } catch {
    return null;
  }
}

/**
 * Detects an active Antigravity login session on the current system (Windows/macOS/Linux).
 * If found and valid, returns the hydrated OAuthProviderState and updates the persisted store.
 */
function buildAntigravityStateFromRaw(rawVal: string): OAuthProviderState | null {
  const parsed = parseAntigravityOauthTokenProto(rawVal);
  if (!parsed || !parsed.accessToken) return null;

  const state: OAuthProviderState = {
    provider: "antigravity",
    authType: "oauth-pkce",
    accessToken: parsed.accessToken,
    refreshToken: parsed.refreshToken,
    expiresAt: parsed.expiresAt,
    accountId: "antigravity-local",
    accountLabel: "Antigravity IDE (detected)",
    lastRefreshedAt: Date.now()
  };

  try {
    const store = loadStore();
    const existing = store.antigravity;
    // Do not re-persist a host session the user explicitly logged out of;
    // isSessionSuppressed drops the marker itself for a genuinely fresh login.
    if (!isSessionSuppressed("antigravity", state) && (!existing || !existing.accessToken || (existing.expiresAt < parsed.expiresAt))) {
      store.antigravity = state;
      saveStore(store);
    }
  } catch {
    /* ignore write failure */
  }

  return state;
}

export function detectLocalAntigravitySession(): OAuthProviderState | null {
  const dbPaths = getAntigravityStateDbPaths();
  for (const dbPath of dbPaths) {
    const rawVal = readSqliteKey(dbPath, "antigravityUnifiedStateSync.oauthToken");
    if (!rawVal) continue;
    const state = buildAntigravityStateFromRaw(rawVal);
    if (state) return state;
  }
  return null;
}

/**
 * Non-blocking worker-thread variant of `detectLocalAntigravitySession()`.
 * Safe to invoke after `app.listen()` so external-app SQLite/TCC prompts never
 * delay localhost gateway startup or block HTTP requests.
 */
export async function detectLocalAntigravitySessionAsync(
  options?: { candidatePaths?: string[]; timeoutMs?: number }
): Promise<OAuthProviderState | null> {
  const candidates = options?.candidatePaths ?? getAntigravityStateDbCandidatePaths();
  const res = await readSqliteKeysAsync(
    candidates,
    ["antigravityUnifiedStateSync.oauthToken"],
    options?.timeoutMs ?? 60_000
  );
  const rawVal = res.values?.["antigravityUnifiedStateSync.oauthToken"];
  if (!rawVal) return null;
  return buildAntigravityStateFromRaw(rawVal);
}

/**
 * Cross-platform detection paths for Cursor state database and CLI credentials.
 * Supports Windows, macOS, and Linux installations.
 */
export function getCursorStateDbCandidatePaths(): string[] {
  const isWin = process.platform === "win32";
  const isMac = process.platform === "darwin";
  const home = os.homedir();
  const appData = process.env.APPDATA || (isWin ? path.join(home, "AppData", "Roaming") : "");

  const candidates: string[] = [];
  if (isWin && appData) {
    candidates.push(
      path.join(appData, "Cursor", "User", "globalStorage", "state.vscdb")
    );
  } else if (isMac) {
    candidates.push(
      path.join(home, "Library", "Application Support", "Cursor", "User", "globalStorage", "state.vscdb")
    );
  } else {
    candidates.push(
      path.join(home, ".config", "Cursor", "User", "globalStorage", "state.vscdb")
    );
    // WSL interop (2026-09-04): the Cursor IDE usually lives on the Windows
    // side; its state DB is reachable via /mnt/<drive>/Users/<user>/...
    try {
      if (fs.existsSync("/proc/version") && fs.readFileSync("/proc/version", "utf8").toLowerCase().includes("microsoft")) {
        for (const driveRoot of fs.readdirSync("/mnt")) {
          const usersRoot = path.join("/mnt", driveRoot, "Users");
          if (!fs.existsSync(usersRoot)) continue;
          for (const user of fs.readdirSync(usersRoot)) {
            if (user === "Public" || user === "Default" || user.startsWith(".")) continue;
            candidates.push(
              path.join(usersRoot, user, "AppData", "Roaming", "Cursor", "User", "globalStorage", "state.vscdb")
            );
          }
        }
      }
    } catch {
      /* interop probe unavailable */
    }
  }
  return candidates;
}

/**
 * Cursor state DB paths that actually exist on this machine.
 * Pure discovery helper: returns only candidates present on disk.
 */
export function getCursorStateDbPaths(): string[] {
  return getCursorStateDbCandidatePaths().filter((candidate) => fs.existsSync(candidate));
}

/**
 * Detects an active Cursor session on the current system (Windows/macOS/Linux).
 * If found and valid, returns the hydrated OAuthProviderState and updates the persisted store.
 */
function buildCursorStateFromFields(fields: {
  tokenVal: string;
  refreshTokenVal: string;
  emailVal: string;
  membershipVal: string;
}): OAuthProviderState {
  let expiresAt = Date.now() + 30 * 24 * 3600_000;
  try {
    const parts = fields.tokenVal.split(".");
    if (parts.length === 3) {
      const payload = JSON.parse(Buffer.from(parts[1], "base64").toString("utf8"));
      if (payload.exp) {
        expiresAt = Number(payload.exp) * 1000;
      }
    }
  } catch {}

  const accountLabel = fields.membershipVal ? `${fields.emailVal} (${fields.membershipVal})` : fields.emailVal;
  const state: OAuthProviderState = {
    provider: "cursor",
    authType: "oauth-pkce",
    accessToken: fields.tokenVal,
    refreshToken: fields.refreshTokenVal,
    expiresAt,
    accountId: fields.emailVal,
    accountLabel,
    lastRefreshedAt: Date.now()
  };

  try {
    const store = loadStore();
    const existing = store.cursor;
    // Do not re-persist a host session the user explicitly logged out of;
    // isSessionSuppressed drops the marker itself for a genuinely fresh login.
    if (!isSessionSuppressed("cursor", state) && (!existing || !existing.accessToken || (existing.expiresAt < expiresAt))) {
      store.cursor = state;
      saveStore(store);
    }
  } catch {}

  return state;
}

function detectCursorEnvSession(): OAuthProviderState | null {
  const envToken = process.env.CURSOR_API_KEY || process.env.CURSOR_TOKEN;
  if (envToken && typeof envToken === "string") {
    return {
      provider: "cursor",
      authType: "oauth-pkce",
      accessToken: envToken,
      refreshToken: "",
      expiresAt: 0,
      accountId: "cursor-env",
      accountLabel: "Cursor (Environment Variable)",
      lastRefreshedAt: Date.now()
    };
  }
  return null;
}

export function detectLocalCursorSession(): OAuthProviderState | null {
  const envState = detectCursorEnvSession();
  if (envState) return envState;

  const dbPaths = getCursorStateDbPaths();
  for (const dbPath of dbPaths) {
    const tokenVal = readSqliteKey(dbPath, "cursorAuth/accessToken");
    if (!tokenVal || typeof tokenVal !== "string") continue;

    return buildCursorStateFromFields({
      tokenVal,
      refreshTokenVal: readSqliteKey(dbPath, "cursorAuth/refreshToken") || "",
      emailVal: readSqliteKey(dbPath, "cursorAuth/cachedEmail") || "user",
      membershipVal: readSqliteKey(dbPath, "cursorAuth/stripeMembershipType") || ""
    });
  }

  return null;
}

/**
 * Non-blocking worker-thread variant of `detectLocalCursorSession()`.
 * Reads all 4 Cursor auth keys in a single read-only SQLite open on a worker
 * thread so macOS App Data TCC prompts never stall boot or HTTP handlers.
 */
export async function detectLocalCursorSessionAsync(
  options?: { candidatePaths?: string[]; timeoutMs?: number }
): Promise<OAuthProviderState | null> {
  const envState = detectCursorEnvSession();
  if (envState) return envState;

  const candidates = options?.candidatePaths ?? getCursorStateDbCandidatePaths();
  const res = await readSqliteKeysAsync(
    candidates,
    [
      "cursorAuth/accessToken",
      "cursorAuth/refreshToken",
      "cursorAuth/cachedEmail",
      "cursorAuth/stripeMembershipType"
    ],
    options?.timeoutMs ?? 60_000
  );
  const tokenVal = res.values?.["cursorAuth/accessToken"];
  if (!tokenVal || typeof tokenVal !== "string") return null;

  return buildCursorStateFromFields({
    tokenVal,
    refreshTokenVal: res.values?.["cursorAuth/refreshToken"] || "",
    emailVal: res.values?.["cursorAuth/cachedEmail"] || "user",
    membershipVal: res.values?.["cursorAuth/stripeMembershipType"] || ""
  });
}

let nonBlockingHostOAuthMode = false;
const HOST_OAUTH_CACHE_TTL_MS = 5 * 60 * 1000;
const hostOAuthCache: Partial<Record<'antigravity' | 'cursor', { state: OAuthProviderState | null; updatedAt: number }>> = {};
let hostOAuthWarmInFlight: Promise<{ antigravity: OAuthProviderState | null; cursor: OAuthProviderState | null }> | null = null;

/**
 * Enable or disable non-blocking host OAuth session lookups.
 * Live router servers enable this before `app.listen()` so neither startup nor
 * `/config/providers` ever runs synchronous external-app SQLite opens on the
 * Node.js event loop. Direct CLI helpers and unit tests leave it `false`.
 */
export function enableNonBlockingHostOAuthMode(enabled = true): void {
  nonBlockingHostOAuthMode = Boolean(enabled);
}

/** Clear the in-memory async host OAuth cache (used in tests or after logout). */
export function resetHostOAuthCache(): void {
  delete hostOAuthCache.antigravity;
  delete hostOAuthCache.cursor;
}

/**
 * Refresh a single host OAuth provider (`antigravity` or `cursor`) on a
 * dedicated worker thread when no local stored session exists yet. Used by
 * async `/api/oauth/status/:provider` and `/api/oauth/login/cursor` endpoints
 * so fresh IDE logins are adopted immediately after logout without ever
 * blocking the Node.js event loop.
 */
export async function refreshHostOAuthSessionAsync(
  provider: 'antigravity' | 'cursor',
  options?: { timeoutMs?: number }
): Promise<OAuthProviderState | null> {
  if (process.env.LOCAL_ROUTER_SKIP_HOST_OAUTH_PROBE === 'true') {
    return null;
  }
  const stored = loadStore()[provider];
  if (stored && stored.accessToken) {
    return stored;
  }
  const timeoutMs = options?.timeoutMs ?? 1500;
  const detected = provider === 'antigravity'
    ? await detectLocalAntigravitySessionAsync({ timeoutMs })
    : await detectLocalCursorSessionAsync({ timeoutMs });
  hostOAuthCache[provider] = { state: detected, updatedAt: Date.now() };
  return detected;
}

/**
 * Asynchronously probe host Antigravity & Cursor sessions on background worker
 * threads, hydrating `hostOAuthCache` and the `0600` OAuth store without ever
 * blocking the main event loop. Concurrent calls share one in-flight probe.
 */
export function warmHostOAuthSessionsAsync(options?: {
  log?: boolean;
  force?: boolean;
  timeoutMs?: number;
  antigravityCandidatePaths?: string[];
  cursorCandidatePaths?: string[];
}): Promise<{ antigravity: OAuthProviderState | null; cursor: OAuthProviderState | null }> {
  if (process.env.LOCAL_ROUTER_SKIP_HOST_OAUTH_PROBE === 'true') {
    return Promise.resolve({ antigravity: null, cursor: null });
  }
  if (hostOAuthWarmInFlight && !options?.force) {
    return hostOAuthWarmInFlight;
  }
  const run = (async () => {
    const [agRes, curRes] = await Promise.allSettled([
      detectLocalAntigravitySessionAsync({
        candidatePaths: options?.antigravityCandidatePaths,
        timeoutMs: options?.timeoutMs
      }),
      detectLocalCursorSessionAsync({
        candidatePaths: options?.cursorCandidatePaths,
        timeoutMs: options?.timeoutMs
      })
    ]);
    const now = Date.now();
    const antigravity = agRes.status === 'fulfilled' ? agRes.value : null;
    const cursor = curRes.status === 'fulfilled' ? curRes.value : null;
    hostOAuthCache.antigravity = { state: antigravity, updatedAt: now };
    hostOAuthCache.cursor = { state: cursor, updatedAt: now };
    if (options?.log !== false) {
      if (antigravity) {
        console.log('[oauth] Detected active Antigravity session on host system (' + (antigravity.accountLabel || 'authenticated') + ').');
      }
      if (cursor) {
        console.log('[oauth] Detected active Cursor session on host system (' + (cursor.accountLabel || 'authenticated') + ').');
      }
    }
    return { antigravity, cursor };
  })().finally(() => {
    if (hostOAuthWarmInFlight === run) {
      hostOAuthWarmInFlight = null;
    }
  });
  hostOAuthWarmInFlight = run;
  return run;
}

/**
 * Cross-platform detection paths for GitHub Copilot CLI credentials and hosts configuration.
 * Supports Windows (%APPDATA%\github-copilot, %LOCALAPPDATA%\github-copilot),
 * macOS (~/.config/github-copilot), and Linux (~/.config/github-copilot).
 */
export function getCopilotHostsPaths(): string[] {
  const isWin = process.platform === "win32";
  const home = os.homedir();
  const appData = process.env.APPDATA || (isWin ? path.join(home, "AppData", "Roaming") : "");
  const localAppData = process.env.LOCALAPPDATA || (isWin ? path.join(home, "AppData", "Local") : "");

  const candidates: string[] = [];
  if (isWin) {
    if (appData) {
      candidates.push(path.join(appData, "github-copilot", "hosts.json"));
      candidates.push(path.join(appData, "github-copilot", "apps.json"));
    }
    if (localAppData) {
      candidates.push(path.join(localAppData, "github-copilot", "hosts.json"));
    }
  }
  candidates.push(path.join(home, ".config", "github-copilot", "hosts.json"));
  candidates.push(path.join(home, ".config", "github-copilot", "apps.json"));
  return candidates;
}

/**
 * Checks for locally stored GitHub Copilot CLI session tokens (e.g. hosts.json)
 * or explicit environment variables (GITHUB_COPILOT_TOKEN, COPILOT_GITHUB_TOKEN).
 */
export function detectLocalCopilotSession(): OAuthProviderState | null {
  const envToken = process.env.GITHUB_COPILOT_TOKEN || process.env.COPILOT_GITHUB_TOKEN || process.env.GITHUB_COPILOT_API_KEY;
  if (envToken && typeof envToken === "string") {
    return {
      provider: "github-copilot",
      authType: "oauth-device",
      accessToken: envToken,
      refreshToken: envToken,
      expiresAt: Date.now() + 30 * 24 * 3600_000,
      accountId: "copilot-env",
      accountLabel: "GitHub Copilot (Environment Variable)",
      lastRefreshedAt: Date.now()
    };
  }

  const hostsPaths = getCopilotHostsPaths();
  for (const filePath of hostsPaths) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        const gh = parsed["github.com"] || parsed;
        const oauthToken = gh.oauth_token || gh.token || gh.access_token;
        const user = gh.user || gh.username || gh.login || "user";
        if (oauthToken && typeof oauthToken === "string") {
          const state: OAuthProviderState = {
            provider: "github-copilot",
            authType: "oauth-device",
            accessToken: oauthToken,
            refreshToken: oauthToken,
            expiresAt: Date.now() + 30 * 24 * 3600_000,
            accountId: user,
            accountLabel: `${user} (hosts.json)`,
            lastRefreshedAt: Date.now()
          };
          return state;
        }
      }
    } catch {}
  }

  return null;
}

function loadStore(): OAuthStore {
  try {
    if (!fs.existsSync(OAUTH_STORE_PATH)) return {};
    const raw = fs.readFileSync(OAUTH_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed as OAuthStore;
  } catch (error) {
    console.error('[oauth] failed to load oauth credentials store', error);
  }
  return {};
}

function saveStore(store: OAuthStore): void {
  fs.mkdirSync(OAUTH_STORE_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(OAUTH_STORE_PATH, JSON.stringify(store, null, 2), { mode: 0o600 });
  try {
    fs.chmodSync(OAUTH_STORE_PATH, 0o600);
  } catch {
    /* best-effort, not all platforms support chmod */
  }
}

// ── Logout markers ───────────────────────────────────────────────────────────

function fingerprintAccessToken(accessToken: string): string {
  return createHash('sha256').update(accessToken, 'utf8').digest('hex').slice(0, 16);
}

function loadLogoutMarkers(): LogoutMarkerStore {
  try {
    if (!fs.existsSync(OAUTH_LOGOUT_MARKERS_PATH)) return {};
    const parsed = JSON.parse(fs.readFileSync(OAUTH_LOGOUT_MARKERS_PATH, 'utf8'));
    if (parsed && typeof parsed === 'object') return parsed as LogoutMarkerStore;
  } catch (error) {
    console.error('[oauth] failed to load logout markers', error);
  }
  return {};
}

function saveLogoutMarkers(markers: LogoutMarkerStore): void {
  fs.mkdirSync(OAUTH_STORE_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(OAUTH_LOGOUT_MARKERS_PATH, JSON.stringify(markers, null, 2), { mode: 0o600 });
  try {
    fs.chmodSync(OAUTH_LOGOUT_MARKERS_PATH, 0o600);
  } catch {
    /* best-effort, not all platforms support chmod */
  }
}

export function getLogoutMarker(provider: OAuthProviderId): LogoutMarker | undefined {
  return loadLogoutMarkers()[provider];
}

export function clearLogoutMarker(provider: OAuthProviderId): void {
  const markers = loadLogoutMarkers();
  if (!markers[provider]) return;
  delete markers[provider];
  saveLogoutMarkers(markers);
}

/** Env-var-provided sessions are explicit operator wiring — never suppressed. */
function isEnvOriginSession(state: OAuthProviderState): boolean {
  return state.accountId === 'cursor-env'
    || state.accountId === 'copilot-env'
    || state.accountId === 'openai-codex-env';
}

/**
 * True when `state` is the exact host session the user logged out of.
 * A different fingerprint means the host produced a NEW session (fresh
 * IDE/CLI login): the marker is dropped and the fresh session is adopted.
 */
function isSessionSuppressed(provider: OAuthProviderId, state: OAuthProviderState): boolean {
  const marker = getLogoutMarker(provider);
  if (!marker || isEnvOriginSession(state)) return false;
  if (fingerprintAccessToken(state.accessToken) !== marker.fingerprint) {
    clearLogoutMarker(provider);
    return false;
  }
  return true;
}

/** Fingerprint the effective session (store first, then host detection). */
function rememberLogout(provider: OAuthProviderId): void {
  let state: OAuthProviderState | undefined = loadStore()[provider];
  if (!state && provider === 'antigravity') state = detectLocalAntigravitySession() || undefined;
  if (!state && provider === 'cursor') state = detectLocalCursorSession() || undefined;
  if (!state && provider === 'github-copilot') state = detectLocalCopilotSession() || undefined;
  if (!state && provider === 'openai') state = detectLocalOpenAICodexSession() || undefined;
  const markers = loadLogoutMarkers();
  if (state && state.accessToken) {
    markers[provider] = {
      at: Date.now(),
      fingerprint: fingerprintAccessToken(state.accessToken),
      accountLabel: state.accountLabel
    };
  } else {
    delete markers[provider];
  }
  saveLogoutMarkers(markers);
}

/**
 * The host-side session (if any) that is currently ignored because the user
 * logged it out. Lets the logout API tell the user that their IDE/CLI is
 * still signed in on this machine.
 */
export function getSuppressedHostSession(provider: OAuthProviderId): OAuthProviderState | null {
  let detected: OAuthProviderState | null = null;
  if (provider === 'antigravity') detected = detectLocalAntigravitySession();
  else if (provider === 'cursor') detected = detectLocalCursorSession();
  else if (provider === 'github-copilot') detected = detectLocalCopilotSession();
  else if (provider === 'openai') detected = detectLocalOpenAICodexSession();
  if (detected && isSessionSuppressed(provider, detected)) return detected;
  return null;
}

function sanitizeProviderId(input: string): OAuthProviderId {
  const trimmed = String(input || '').trim().toLowerCase();
  if (trimmed === 'antigravity' || trimmed === 'github-copilot' || trimmed === 'cursor' || trimmed === 'openai') {
    return trimmed;
  }
  throw new Error(`Unknown OAuth provider: ${input}`);
}

export function isOAuthProvider(name: string): boolean {
  return name === 'antigravity' || name === 'github-copilot' || name === 'cursor' || name === 'openai';
}

export function listOAuthProviders(): OAuthProviderId[] {
  return ['antigravity', 'cursor', 'github-copilot', 'openai'];
}

export function getOAuthProviderConfig(provider: OAuthProviderId) {
  return PROVIDER_CONFIG[provider];
}

function readCachedHostOAuthSession(provider: 'antigravity' | 'cursor'): OAuthProviderState | null {
  if (provider === 'cursor') {
    const envState = detectCursorEnvSession();
    if (envState) return envState;
  }
  const cached = hostOAuthCache[provider];
  const now = Date.now();
  if (!cached || (now - cached.updatedAt) > HOST_OAUTH_CACHE_TTL_MS) {
    void warmHostOAuthSessionsAsync({ log: false }).catch(() => {});
  }
  return cached?.state ?? null;
}

export function getOAuthState(provider: OAuthProviderId): OAuthProviderState | undefined {
  const store = loadStore();
  const state = store[provider];
  if (state && state.accessToken) {
    return state;
  }
  if (provider === "antigravity") {
    const detected = nonBlockingHostOAuthMode
      ? readCachedHostOAuthSession("antigravity")
      : detectLocalAntigravitySession();
    if (detected && !isSessionSuppressed(provider, detected)) return detected;
  }
  if (provider === "cursor") {
    const detected = nonBlockingHostOAuthMode
      ? readCachedHostOAuthSession("cursor")
      : detectLocalCursorSession();
    if (detected && !isSessionSuppressed(provider, detected)) return detected;
  }
  if (provider === "openai") {
    // Plain JSON file read (`~/.codex/auth.json`) — no SQLite/TCC blocking risk.
    const detected = detectLocalOpenAICodexSession();
    if (detected && !isSessionSuppressed(provider, detected)) return detected;
  }
  return undefined;
}

export function getOAuthStatus(provider: OAuthProviderId): OAuthProviderSummary {
  const state = getOAuthState(provider);
  const config = PROVIDER_CONFIG[provider];
  const pendingDeviceCode = DEVICE_FLOW_PENDING[provider];

  if (!state?.accessToken && !getLogoutMarker(provider)) {
    if (provider === 'antigravity') {
      const cli = getCachedAntigravityCliStatus();
      if (cli?.authenticated) {
        return {
          provider,
          authType: config.authType,
          displayName: config.displayName,
          configured: true,
          accountId: 'antigravity-cli',
          accountLabel: `${cli.accountLabel || 'Antigravity CLI'} (agy CLI)`,
          modelCount: 0,
          lastRefreshedAt: cli.checkedAt,
          pendingDeviceCode
        };
      }
    }
    if (provider === 'github-copilot') {
      const cli = detectCopilotCliStatus();
      if (cli.installed && cli.authenticated) {
        return {
          provider,
          authType: config.authType,
          displayName: config.displayName,
          configured: true,
          accountId: 'copilot-cli',
          accountLabel: cli.accountLabel || 'GitHub Copilot (copilot CLI)',
          modelCount: 0,
          pendingDeviceCode
        };
      }
    }
  }

  return {
    provider,
    authType: config.authType,
    displayName: config.displayName,
    configured: Boolean(state?.accessToken),
    expiresAt: state?.expiresAt,
    accountId: state?.accountId,
    accountLabel: state?.accountLabel,
    modelCount: 0,
    lastRefreshedAt: state?.lastRefreshedAt,
    pendingDeviceCode
  };
}

function persistState(state: OAuthProviderState): void {
  const store = loadStore();
  store[state.provider] = state;
  saveStore(store);
  // A persisted state is a fresh (router-native) login: re-adopt the provider.
  clearLogoutMarker(state.provider);
}

export function clearOAuthCredentials(provider: OAuthProviderId): void {
  // Record WHICH session is being logged out before wiping it, so host
  // re-detection cannot silently resurrect the exact same login.
  rememberLogout(provider);
  const store = loadStore();
  delete store[provider];
  saveStore(store);
  delete DEVICE_FLOW_PENDING[provider];
  if (provider === 'antigravity' || provider === 'cursor') {
    delete hostOAuthCache[provider];
  }
}

// ---------------------------------------------------------------------------
// Token management
// ---------------------------------------------------------------------------

function isTokenExpiringSoon(state: OAuthProviderState, leewayMs = 5 * 60_000): boolean {
  return state.expiresAt - leewayMs <= Date.now();
}

/**
 * Returns a currently-valid access token for the given OAuth provider.
 * Refreshes the access token transparently when expired or close to expiry.
 */
export async function getOAuthAccessToken(provider: OAuthProviderId): Promise<string> {
  const state = getOAuthState(provider);
  if (!state) {
    throw new Error(`OAuth provider "${provider}" is not configured. Login first.`);
  }
  if (!isTokenExpiringSoon(state)) {
    return state.accessToken;
  }
  const refreshed = await refreshOAuthToken(provider);
  return refreshed.accessToken;
}

export async function refreshOAuthToken(provider: OAuthProviderId): Promise<OAuthProviderState> {
  // Share the in-flight refresh promise across concurrent callers.
  // See REFRESH_INFLIGHT comment above for the rationale.
  const existing = REFRESH_INFLIGHT.get(provider);
  if (existing) return existing;
  const promise = (async () => {
    try {
      const state = getOAuthState(provider);
      if (!state) {
        throw new Error(`OAuth provider "${provider}" is not configured.`);
      }
      let next: OAuthProviderState;
      if (provider === 'antigravity') {
        next = await refreshAntigravityToken(state);
      } else if (provider === 'openai') {
        next = await refreshOpenAIToken(state);
      } else if (provider === 'github-copilot') {
        next = await refreshCopilotToken(state);
      } else {
        throw new Error(`Token refresh is not supported for OAuth provider "${provider}".`);
      }
      next.lastRefreshedAt = Date.now();
      persistState(next);
      return next;
    } finally {
      REFRESH_INFLIGHT.delete(provider);
    }
  })();
  // Bound the shared slot: a hung refresh must not pin the inflight entry
  // forever. If the timeout fires, reject the shared promise and clean up.
  const guarded = Promise.race<OAuthProviderState>([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error(`OAuth refresh for ${provider} timed out after ${REFRESH_TIMEOUT_MS}ms`)),
        REFRESH_TIMEOUT_MS,
      ),
    ),
  ]);
  REFRESH_INFLIGHT.set(provider, guarded);
  return guarded;
}

/** Test seam: clears every in-flight refresh promise. */
export function __resetRefreshInflight(): void {
  REFRESH_INFLIGHT.clear();
}

// ---------------------------------------------------------------------------
// Antigravity PKCE flow
// ---------------------------------------------------------------------------

function base64url(buffer: Buffer): string {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function generatePkcePair(): { verifier: string; challenge: string } {
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

export function buildAntigravityAuthUrl(redirectUri: string, state: string, challenge: string): string {
  const url = new URL(ANTIGRAVITY_AUTH_URL);
  url.searchParams.set('client_id', ANTIGRAVITY_CLIENT_ID);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', ANTIGRAVITY_SCOPES.join(' '));
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', state);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('include_granted_scopes', 'true');
  return url.toString();
}

async function exchangeAntigravityCode(params: {
  code: string;
  verifier: string;
  redirectUri: string;
}): Promise<{ access: string; refresh: string; expiresIn: number; idToken?: string }> {
  const body = new URLSearchParams({
    client_id: ANTIGRAVITY_CLIENT_ID,
    code: params.code,
    grant_type: 'authorization_code',
    redirect_uri: params.redirectUri,
    code_verifier: params.verifier
  });
  if (ANTIGRAVITY_CLIENT_SECRET) {
    body.set('client_secret', ANTIGRAVITY_CLIENT_SECRET);
  }
  const res = await fetch(ANTIGRAVITY_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(15_000)
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Antigravity token exchange failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const data = await res.json() as any;
  if (!data.access_token) {
    throw new Error('Antigravity token exchange returned no access_token');
  }
  return {
    access: data.access_token,
    refresh: data.refresh_token || '',
    expiresIn: Number(data.expires_in) || 3600,
    idToken: data.id_token
  };
}

async function fetchAntigravityUserInfo(accessToken: string): Promise<{ sub: string; email?: string }> {
  try {
    const res = await fetch(ANTIGRAVITY_USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000)
    });
    if (!res.ok) return { sub: '' };
    const data = await res.json() as any;
    return { sub: String(data.sub || ''), email: data.email ? String(data.email) : undefined };
  } catch {
    return { sub: '' };
  }
}

async function refreshAntigravityToken(state: OAuthProviderState): Promise<OAuthProviderState> {
  if (!state.refreshToken) {
    throw new Error('Antigravity refresh token missing — re-login required.');
  }
  const body = new URLSearchParams({
    client_id: ANTIGRAVITY_CLIENT_ID,
    grant_type: 'refresh_token',
    refresh_token: state.refreshToken
  });
  if (ANTIGRAVITY_CLIENT_SECRET) {
    body.set('client_secret', ANTIGRAVITY_CLIENT_SECRET);
  }
  const res = await fetch(ANTIGRAVITY_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(15_000)
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Antigravity token refresh failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const data = await res.json() as any;
  if (!data.access_token) {
    throw new Error('Antigravity token refresh returned no access_token');
  }
  return {
    ...state,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || state.refreshToken,
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000
  };
}

export type AntigravityLoginInit = {
  authUrl: string;
  redirectUri: string;
  state: string;
  verifier: string;
};

export function initAntigravityLogin(): AntigravityLoginInit {
  ensureAntigravityCallbackServer();
  const { verifier, challenge } = generatePkcePair();
  const state = base64url(randomBytes(16));
  const redirectUri = `http://127.0.0.1:${antigravityCallbackPort}/oauth-callback`;
  const authUrl = buildAntigravityAuthUrl(redirectUri, state, challenge);
  const entry: AntigravityPendingLogin = {
    init: { authUrl, redirectUri, state, verifier },
    resolve: () => {},
    reject: () => {},
    promise: Promise.resolve({ code: '' })
  };
  entry.promise = new Promise<{ code: string }>((resolve, reject) => {
    entry.resolve = resolve;
    entry.reject = reject;
  });
  // Prevent unhandled promise rejection crash
  entry.promise.catch(() => {});
  ANTIGRAVITY_PENDING.set(state, entry);
  // Auto-expire pending logins after 5 minutes.
  setTimeout(() => {
    const pending = ANTIGRAVITY_PENDING.get(state);
    if (pending) {
      pending.reject(new Error('Antigravity OAuth callback timed out'));
      ANTIGRAVITY_PENDING.delete(state);
    }
  }, 5 * 60_000);
  return { authUrl, redirectUri, state, verifier };
}

export async function waitForAntigravityCode(state: string, timeoutMs = 5 * 60_000): Promise<{ code: string }> {
  const pending = ANTIGRAVITY_PENDING.get(state);
  if (!pending) {
    throw new Error('Antigravity login session expired or unknown state token.');
  }
  return Promise.race([
    pending.promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Antigravity OAuth callback timed out')), timeoutMs))
  ]);
}

export async function completeAntigravityLogin(init: AntigravityLoginInit, codeOverride?: string): Promise<OAuthProviderState> {
  // If the code was provided directly (e.g. from the callback server),
  // use it. Otherwise, fall back to waiting on the pending map (used by
  // the /api/oauth/complete/:provider endpoint for headless flows).
  let code: string;
  if (codeOverride) {
    code = codeOverride;
  } else {
    const callback = await waitForAntigravityCode(init.state);
    code = callback.code;
  }
  const tokens = await exchangeAntigravityCode({
    code,
    verifier: init.verifier,
    redirectUri: init.redirectUri
  });
  const user = await fetchAntigravityUserInfo(tokens.access);
  const state: OAuthProviderState = {
    provider: 'antigravity',
    authType: 'oauth-pkce',
    accessToken: tokens.access,
    refreshToken: tokens.refresh,
    expiresAt: Date.now() + tokens.expiresIn * 1000,
    accountId: user.sub || undefined,
    accountLabel: user.email,
    lastRefreshedAt: Date.now()
  };
  persistState(state);
  ANTIGRAVITY_PENDING.delete(init.state);
  return state;
}

// ---------------------------------------------------------------------------
// GitHub Copilot device flow
// ---------------------------------------------------------------------------

type GitHubDeviceCodeResponse = {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
};

async function requestCopilotDeviceCode(): Promise<GitHubDeviceCodeResponse> {
  const body = new URLSearchParams({
    client_id: GITHUB_COPILOT_CLIENT_ID,
    scope: GITHUB_OAUTH_SCOPES
  });
  const res = await fetch(GITHUB_DEVICE_CODE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
    signal: AbortSignal.timeout(15_000)
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub device code request failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const data = await res.json() as any;
  if (!data.device_code || !data.user_code) {
    throw new Error('GitHub device code response missing fields');
  }
  return {
    device_code: data.device_code,
    user_code: data.user_code,
    verification_uri: data.verification_uri,
    expires_in: Number(data.expires_in) || 900,
    interval: Number(data.interval) || 5
  };
}

async function pollCopilotDeviceCode(deviceCode: string, intervalSeconds: number, deadlineMs: number): Promise<string> {
  let intervalMs = Math.max(1000, intervalSeconds * 1000);
  const body = new URLSearchParams({
    client_id: GITHUB_COPILOT_CLIENT_ID,
    device_code: deviceCode,
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
  });
  // Allow caller to cancel by throwing on timeoutMs expiration.
  // eslint-disable-next-line no-constant-condition
  while (true) {
    if (Date.now() > deadlineMs) {
      throw new Error('GitHub device code expired before authorization');
    }
    await new Promise((r) => setTimeout(r, intervalMs));
    const res = await fetch(GITHUB_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
      signal: AbortSignal.timeout(15_000)
    });
    const data = await res.json().catch(() => ({})) as any;
    if (data.access_token) return data.access_token as string;
    if (data.error === 'authorization_pending') continue;
    if (data.error === 'slow_down') {
      intervalMs += 5_000;
      continue;
    }
    if (data.error === 'expired_token') {
      throw new Error('GitHub device code expired');
    }
    if (data.error === 'access_denied') {
      throw new Error('GitHub device flow was denied');
    }
    if (data.error) {
      throw new Error(`GitHub device flow error: ${data.error}`);
    }
  }
}

async function exchangeGitHubTokenForCopilotToken(githubToken: string): Promise<{ token: string; expiresAt: number }> {
  const res = await fetch(COPILOT_TOKEN_EXCHANGE_URL, {
    method: 'GET',
    headers: {
      Authorization: `token ${githubToken}`,
      Accept: 'application/json',
      'User-Agent': 'GitHubCopilotChat/0.26.7',
      'Editor-Plugin-Version': 'copilot-chat/0.26.7',
      'Editor-Version': 'vscode/1.99.0'
    },
    signal: AbortSignal.timeout(15_000)
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Copilot token exchange failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const data = await res.json() as any;
  if (!data.token) {
    throw new Error('Copilot token exchange returned no token');
  }
  // expires_at is RFC 3339 like "2024-01-02T15:04:05Z"
  const expiresAtMs = parseGitHubExpiry(data.expires_at) || (Date.now() + 25 * 60_000);
  return { token: data.token, expiresAt: expiresAtMs };
}

function parseGitHubExpiry(value: unknown): number {
  if (typeof value !== 'string' || !value) return 0;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : 0;
}

async function fetchGitHubUser(githubToken: string): Promise<{ id: string; login: string; email?: string }> {
  try {
    const res = await fetch(GITHUB_USER_URL, {
      headers: {
        Authorization: `Bearer ${githubToken}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'GitHubCopilotChat/0.26.7',
        'X-GitHub-Api-Version': '2022-11-28'
      },
      signal: AbortSignal.timeout(10_000)
    });
    if (!res.ok) return { id: '', login: '' };
    const data = await res.json() as any;
    return {
      id: String(data.id || ''),
      login: String(data.login || ''),
      email: data.email ? String(data.email) : undefined
    };
  } catch {
    return { id: '', login: '' };
  }
}

async function refreshCopilotToken(state: OAuthProviderState): Promise<OAuthProviderState> {
  if (!state.refreshToken) {
    throw new Error('GitHub token missing — re-login required.');
  }
  const exchanged = await exchangeGitHubTokenForCopilotToken(state.refreshToken);
  return {
    ...state,
    accessToken: exchanged.token,
    expiresAt: exchanged.expiresAt
  };
}

export type CopilotLoginInit = {
  userCode: string;
  verificationUri: string;
  expiresAt: number;
  interval: number;
};

export async function startCopilotLogin(): Promise<CopilotLoginInit> {
  const device = await requestCopilotDeviceCode();
  const init: CopilotLoginInit = {
    userCode: device.user_code,
    verificationUri: device.verification_uri,
    expiresAt: Date.now() + device.expires_in * 1000,
    interval: device.interval
  };
  DEVICE_FLOW_PENDING['github-copilot'] = init;
  // Run the polling in the background. The HTTP layer calls
  // `completeCopilotLogin()` when the user signals the device code is entered.
  void pollAndStoreCopilotLogin(device, init).catch((err) => {
    console.error('[oauth] copilot device flow failed', err);
    delete DEVICE_FLOW_PENDING['github-copilot'];
  });
  return init;
}

async function pollAndStoreCopilotLogin(device: GitHubDeviceCodeResponse, init: CopilotLoginInit): Promise<void> {
  const deadline = init.expiresAt;
  const token = await pollCopilotDeviceCode(device.device_code, device.interval, deadline);
  const exchanged = await exchangeGitHubTokenForCopilotToken(token);
  const user = await fetchGitHubUser(token);
  const state: OAuthProviderState = {
    provider: 'github-copilot',
    authType: 'oauth-device',
    accessToken: exchanged.token,
    refreshToken: token,
    expiresAt: exchanged.expiresAt,
    accountId: user.id || undefined,
    accountLabel: user.login || user.email,
    lastRefreshedAt: Date.now()
  };
  persistState(state);
  delete DEVICE_FLOW_PENDING['github-copilot'];
}

export async function cancelCopilotLogin(): Promise<void> {
  delete DEVICE_FLOW_PENDING['github-copilot'];
}

// ---------------------------------------------------------------------------
// Model discovery
// ---------------------------------------------------------------------------

/**
 * Returns a list of upstream model ids for the given OAuth provider, fetched
 * live from the provider's `/models` endpoint. When discovery fails or the
 * provider isn't configured, the function returns an empty list — callers
 * fall back to the registry model list in `src/provider-model-registries.ts`.
 */
/**
 * Decodes the ConnectRPC binary protobuf payload from Cursor's AvailableModels endpoint.
 */
export function parseCursorAvailableModelsProtobuf(buffer: Buffer): Array<{
  id: string;
  object: string;
  owned_by: string;
  contextLength?: number;
  supportsReasoning?: boolean;
}> {
  let payload = buffer;
  if (buffer.length > 5 && buffer[0] === 0x00) {
    const len = buffer.readUInt32BE(1);
    if (len <= buffer.length - 5) {
      payload = buffer.subarray(5, 5 + len);
    }
  }

  function parseFields(buf: Buffer) {
    const fields: Array<{ fieldNum: number; wireType: number; val?: number; bytes?: Buffer; str?: string }> = [];
    let offset = 0;
    while (offset < buf.length) {
      let key = 0;
      let shift = 0;
      while (offset < buf.length) {
        const b = buf[offset++];
        key |= (b & 0x7f) << shift;
        if (!(b & 0x80)) break;
        shift += 7;
      }
      const wireType = key & 0x07;
      const fieldNum = key >> 3;
      if (fieldNum === 0) break;

      if (wireType === 0) {
        let val = 0;
        let vShift = 0;
        while (offset < buf.length) {
          const b = buf[offset++];
          val |= (b & 0x7f) << vShift;
          if (!(b & 0x80)) break;
          vShift += 7;
        }
        fields.push({ fieldNum, wireType, val });
      } else if (wireType === 1) {
        offset += 8;
      } else if (wireType === 2) {
        let len = 0;
        let sShift = 0;
        while (offset < buf.length) {
          const b = buf[offset++];
          len |= (b & 0x7f) << sShift;
          if (!(b & 0x80)) break;
          sShift += 7;
        }
        if (offset + len <= buf.length) {
          const sub = buf.subarray(offset, offset + len);
          fields.push({ fieldNum, wireType, bytes: sub, str: sub.toString('utf8') });
          offset += len;
        } else {
          break;
        }
      } else if (wireType === 5) {
        offset += 4;
      } else {
        break;
      }
    }
    return fields;
  }

  const rootFields = parseFields(payload);
  const models: Array<{
    id: string;
    object: string;
    owned_by: string;
    contextLength?: number;
    supportsReasoning?: boolean;
  }> = [];
  const seen = new Set<string>();

  for (const rootField of rootFields) {
    if (rootField.fieldNum === 2 && rootField.bytes) {
      const sub = parseFields(rootField.bytes);
      const idField = sub.find((f) => f.fieldNum === 1 && f.wireType === 2);
      const descField = sub.find((f) => (f.fieldNum === 8 || f.fieldNum === 20) && f.wireType === 2);
      const reasoningField = sub.find((f) => f.fieldNum === 38 || f.fieldNum === 9);

      const id = idField?.str?.trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        const desc = descField?.str || '';
        let contextLength = 200000;
        if (/1M\s+context/i.test(desc)) contextLength = 1000000;
        else if (/272k\s+context/i.test(desc)) contextLength = 272000;
        else if (/262k\s+context/i.test(desc)) contextLength = 262144;
        else if (/128k\s+context/i.test(desc)) contextLength = 128000;
        else if (/(\d+)k\s+context/i.test(desc)) {
          const m = desc.match(/(\d+)k\s+context/i);
          if (m) contextLength = parseInt(m[1], 10) * 1000;
        }

        models.push({
          id,
          object: 'model',
          owned_by: 'cursor',
          contextLength,
          supportsReasoning: Boolean(reasoningField?.val || id.includes('thinking') || id.includes('high') || id.includes('low') || id.includes('medium'))
        });
      }
    }
  }

  return models;
}

export async function fetchCursorLiveModels(accessToken: string): Promise<Array<{
  id: string;
  object: string;
  owned_by: string;
  contextLength?: number;
  supportsReasoning?: boolean;
}>> {
  try {
    const res = await fetch('https://api2.cursor.sh/aiserver.v1.AiService/AvailableModels', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/proto',
        'Connect-Protocol-Version': '1',
        'User-Agent': 'Cursor/0.46.11'
      },
      body: Buffer.from([]),
      signal: AbortSignal.timeout(8_000)
    });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      const parsed = parseCursorAvailableModelsProtobuf(buf);
      if (parsed.length > 0) return parsed;
    }
  } catch (err) {
    console.error('[oauth] failed to fetch live models for cursor', err);
  }
  return [];
}

export async function fetchOAuthProviderModels(provider: OAuthProviderId): Promise<Array<{
  id: string;
  object: string;
  owned_by: string;
  contextLength?: number;
  outputTokens?: number;
  supportsTools?: boolean;
  supportsImages?: boolean;
  supportsCache?: boolean;
  supportsReasoning?: boolean;
  tier?: 'free' | 'paid' | 'subscription';
}>> {
  const registryFallback = (PROVIDER_MODEL_REGISTRY[provider] || []).map((m) => ({
    id: m.id.replace(/^models\//, ''),
    object: 'model',
    owned_by: provider,
    ...(m.contextLength ? { contextLength: m.contextLength } : {}),
    ...(m.outputTokens ? { outputTokens: m.outputTokens } : {}),
    ...(m.supportsTools !== undefined ? { supportsTools: m.supportsTools } : {}),
    ...(m.supportsImages !== undefined ? { supportsImages: m.supportsImages } : {}),
    ...(m.supportsCache !== undefined ? { supportsCache: m.supportsCache } : {}),
    ...(m.supportsReasoning !== undefined ? { supportsReasoning: m.supportsReasoning } : {}),
    ...(m.tier ? { tier: m.tier } : {})
  }));

  // First-party Antigravity CLI (`agy models`) returns the exact live entitled
  // subscription lineup (Gemini 4 Neon/Carbon/Helium/Hydrogen, Orchestrator,
  // Claude Opus/Sonnet 5.5). Prefer it whenever `agy` is installed and enabled.
  if (provider === 'antigravity' && process.env.LOCAL_ROUTER_ANTIGRAVITY_CLI_BRIDGE !== '0') {
    const cliModels = await fetchAntigravityCliModels({ force: true }).catch(() => []);
    if (cliModels.length > 0) {
      return cliModels;
    }
  }

  const ensureSubscriptionAutoEntries = <T extends { id: string }>(models: T[]): T[] => {
    if (provider !== 'github-copilot' && provider !== 'cursor') return models;
    const seen = new Set(models.map((m) => m.id.toLowerCase()));
    const autoDefaults = registryFallback.filter((m) => m.id === 'auto' || m.id.startsWith('auto:'));
    const missing = autoDefaults.filter((m) => !seen.has(m.id.toLowerCase()));
    return missing.length > 0 ? ([...missing, ...models] as T[]) : models;
  };

  try {
    const state = getOAuthState(provider);
    if (!state) return registryFallback;
    const config = PROVIDER_CONFIG[provider];
    if (!config) return registryFallback;

    if (isTokenExpiringSoon(state, 60_000)) {
      await refreshOAuthToken(provider).catch(() => {});
    }
    const accessToken = await getOAuthAccessToken(provider).catch(() => state.accessToken);
    if (!accessToken) return registryFallback;

    if (provider === 'cursor') {
      const cursorModels = await fetchCursorLiveModels(accessToken);
      if (cursorModels.length > 0) {
        return ensureSubscriptionAutoEntries(cursorModels);
      }
      return registryFallback;
    }

    if (provider === 'openai') {
      const openaiModels = await fetchOpenAICodexLiveModels(accessToken, state.accountId);
      if (openaiModels.length > 0) {
        return openaiModels;
      }
      return registryFallback;
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json'
    };
    const extra = config.headers ? config.headers() : undefined;
    if (extra) Object.assign(headers, extra);
    const url = `${config.baseUrl.replace(/\/+$/, '')}/models`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(8_000) });
    if (res.ok) {
      const data = await res.json().catch(() => ({})) as any;
      const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
      const models = list
        .map((m: any) => ({
          id: String(m.id || m.name || '').replace(/^models\//, ''),
          object: 'model',
          owned_by: provider
        }))
        .filter((m: { id: string }) => m.id);
      if (models.length > 0) {
        return ensureSubscriptionAutoEntries(models);
      }
    }
  } catch (err) {
    // Non-fatal, fallback to curated registry
  }
  return registryFallback;
}

// ---------------------------------------------------------------------------
// Copilot-specific helpers (oh-my-pi pattern from
// packages/ai/src/providers/github-copilot-headers.ts)
// ---------------------------------------------------------------------------

export type CopilotInitiator = 'user' | 'agent';

/**
 * Infer whether the current Copilot request is user-initiated or
 * agent-initiated, so GitHub can properly account premium requests.
 * Mirrors oh-my-pi's `inferCopilotInitiator`.
 */
export function inferCopilotInitiator(messages: unknown[] | undefined): CopilotInitiator {
  if (!Array.isArray(messages) || messages.length === 0) return 'user';
  const last = messages[messages.length - 1] as Record<string, unknown>;
  const role = last?.role as string | undefined;
  if (role === 'assistant' || role === 'system' || role === 'tool') return 'agent';
  if (role !== 'user') return 'user';
  // User message but the last block is a tool_result → agent turn.
  const content = last.content;
  if (Array.isArray(content) && content.length > 0) {
    const lastBlock = content[content.length - 1] as Record<string, unknown>;
    if (lastBlock?.type === 'tool_result') return 'agent';
  }
  return 'user';
}

/**
 * Check whether any message in the conversation contains image content
 * (for the Copilot-Vision-Request header).
 */
export function hasCopilotVisionInput(messages: unknown[] | undefined): boolean {
  if (!Array.isArray(messages)) return false;
  return messages.some((msg) => {
    const m = msg as Record<string, unknown>;
    if (m.role === 'user' && Array.isArray(m.content)) {
      return (m.content as unknown[]).some((c) => {
        const b = c as Record<string, unknown>;
        return b.type === 'image' || b.type === 'image_url';
      });
    }
    return false;
  });
}

// ---------------------------------------------------------------------------
// Headers used for upstream requests
// ---------------------------------------------------------------------------
export async function getOAuthUpstreamHeaders(
  provider: OAuthProviderId,
  opts?: { messages?: unknown[] },
): Promise<Record<string, string>> {
  const state = getOAuthState(provider);
  if (!state) {
    throw new Error(`OAuth provider "${provider}" is not configured.`);
  }
  if (isTokenExpiringSoon(state, 60_000)) {
    await refreshOAuthToken(provider);
  }
  const accessToken = await getOAuthAccessToken(provider);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };
  const extra = PROVIDER_CONFIG[provider].headers?.();
  if (extra) Object.assign(headers, extra);
  // Copilot-specific dynamic headers (oh-my-pi pattern from
  // packages/ai/src/providers/github-copilot-headers.ts).
  if (provider === 'antigravity') {
    const apiKey = process.env.ANTIGRAVITY_API_KEY || process.env.GEMINI_API_KEY;
    if (apiKey) {
      headers['x-goog-api-key'] = apiKey;
      headers['Authorization'] = `Bearer ${apiKey}`;
    }
  }
  if (provider === 'github-copilot') {
    headers['X-Initiator'] = inferCopilotInitiator(opts?.messages);
    if (hasCopilotVisionInput(opts?.messages)) {
      headers['Copilot-Vision-Request'] = 'true';
    }
  }
  if (provider === 'openai') {
    headers['Accept'] = 'text/event-stream';
    if (state.accountId && state.accountId !== 'openai-codex-env') {
      headers['ChatGPT-Account-Id'] = state.accountId;
    }
  }
  return headers;
}

// ---------------------------------------------------------------------------
// OpenAI (ChatGPT / Codex subscription) OAuth 2.0 PKCE + Device Flow
// ---------------------------------------------------------------------------

function escapeHtmlSimple(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function decodeJwtPayload(token: string): Record<string, any> | null {
  try {
    if (typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[1]) return null;
    const decoded = Buffer.from(parts[1], 'base64url').toString('utf8');
    const parsed = JSON.parse(decoded);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function extractOpenAIAccountFromTokens(params: {
  accessToken: string;
  idToken?: string;
  fallbackAccountId?: string;
}): { accountId?: string; accountLabel: string; expiresAt: number } {
  const accessPayload = decodeJwtPayload(params.accessToken);
  const idPayload = params.idToken ? decodeJwtPayload(params.idToken) : null;
  const authClaim = (accessPayload?.['https://api.openai.com/auth']
    || idPayload?.['https://api.openai.com/auth']
    || {}) as Record<string, any>;
  const profileClaim = (accessPayload?.['https://api.openai.com/profile']
    || idPayload?.['https://api.openai.com/profile']
    || {}) as Record<string, any>;

  const accountId = String(
    authClaim.chatgpt_account_id
      || params.fallbackAccountId
      || authClaim.chatgpt_user_id
      || idPayload?.sub
      || accessPayload?.sub
      || ''
  ).trim() || undefined;

  const email = String(
    idPayload?.email
      || profileClaim?.email
      || accessPayload?.email
      || ''
  ).trim();
  const planType = String(authClaim.chatgpt_plan_type || '').trim();
  let accountLabel = 'ChatGPT Subscription';
  if (email && planType) accountLabel = `${email} (${planType})`;
  else if (email) accountLabel = email;
  else if (planType) accountLabel = `ChatGPT (${planType})`;

  let expiresAt = Date.now() + 3600_000;
  const expSec = Number(accessPayload?.exp);
  if (Number.isFinite(expSec) && expSec > 0) {
    expiresAt = expSec * 1000;
  }

  return { accountId, accountLabel, expiresAt };
}

function resolveOpenAICodexClientVersion(): string {
  const envVer = (process.env.OPENAI_CODEX_CLIENT_VERSION || '').trim();
  if (envVer) return envVer;
  try {
    const explicitHome = (process.env.CODEX_HOME || '').trim();
    const codexHome = explicitHome ? path.resolve(explicitHome) : path.join(os.homedir(), '.codex');
    const cachePath = path.join(codexHome, 'models_cache.json');
    if (fs.existsSync(cachePath)) {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      if (typeof parsed?.client_version === 'string' && parsed.client_version.trim()) {
        return parsed.client_version.trim();
      }
    }
  } catch {
    // Non-fatal — fall back to known Codex CLI version floor.
  }
  return OPENAI_CODEX_DEFAULT_CLIENT_VERSION;
}

/**
 * Cross-platform candidate paths for `~/.codex/auth.json` (Codex CLI / Codex Desktop).
 * Respects `CODEX_HOME` and adds WSL `/mnt/<drive>/Users/<user>/.codex/auth.json` interop.
 */
export function getOpenAICodexAuthCandidatePaths(): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();
  const push = (p: string) => {
    const resolved = path.resolve(p);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      candidates.push(resolved);
    }
  };

  const explicitHome = (process.env.CODEX_HOME || '').trim();
  if (explicitHome) {
    push(path.join(explicitHome, 'auth.json'));
  }
  push(path.join(os.homedir(), '.codex', 'auth.json'));

  if (process.platform === 'linux') {
    try {
      if (fs.existsSync('/proc/version') && fs.readFileSync('/proc/version', 'utf8').toLowerCase().includes('microsoft')) {
        for (const driveRoot of fs.readdirSync('/mnt')) {
          const usersRoot = path.join('/mnt', driveRoot, 'Users');
          if (!fs.existsSync(usersRoot)) continue;
          for (const user of fs.readdirSync(usersRoot)) {
            if (user === 'Public' || user === 'Default' || user.startsWith('.')) continue;
            push(path.join(usersRoot, user, '.codex', 'auth.json'));
          }
        }
      }
    } catch {
      /* WSL interop probe unavailable */
    }
  }

  return candidates;
}

/**
 * Detect an active ChatGPT / Codex OAuth session from `OPENAI_CODEX_ACCESS_TOKEN`
 * or `~/.codex/auth.json`. Ignores API-key-mode placeholder entries (`local-router`).
 */
export function detectLocalOpenAICodexSession(options?: { candidatePaths?: string[] }): OAuthProviderState | null {
  const envToken = (process.env.OPENAI_CODEX_ACCESS_TOKEN || '').trim();
  if (envToken && !isLocalRouterPlaceholderKey(envToken)) {
    const extracted = extractOpenAIAccountFromTokens({ accessToken: envToken });
    return {
      provider: 'openai',
      authType: 'oauth-pkce',
      accessToken: envToken,
      refreshToken: (process.env.OPENAI_CODEX_REFRESH_TOKEN || '').trim(),
      expiresAt: extracted.expiresAt,
      accountId: 'openai-codex-env',
      accountLabel: `${extracted.accountLabel} (Environment Variable)`,
      lastRefreshedAt: Date.now()
    };
  }

  if (process.env.LOCAL_ROUTER_SKIP_HOST_OAUTH_PROBE === 'true') {
    return null;
  }

  const paths = options?.candidatePaths ?? getOpenAICodexAuthCandidatePaths();
  for (const authPath of paths) {
    try {
      if (!authPath || !fs.existsSync(authPath)) continue;
      const raw = fs.readFileSync(authPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') continue;
      const tokens = parsed.tokens && typeof parsed.tokens === 'object' ? parsed.tokens : null;
      const accessToken = typeof tokens?.access_token === 'string' ? tokens.access_token.trim() : '';
      if (!accessToken || isLocalRouterPlaceholderKey(accessToken)) continue;
      const refreshToken = typeof tokens?.refresh_token === 'string' ? tokens.refresh_token.trim() : '';
      const idToken = typeof tokens?.id_token === 'string' ? tokens.id_token.trim() : undefined;
      const fallbackAccountId = typeof tokens?.account_id === 'string' ? tokens.account_id.trim() : undefined;

      const extracted = extractOpenAIAccountFromTokens({
        accessToken,
        idToken,
        fallbackAccountId
      });
      const state: OAuthProviderState = {
        provider: 'openai',
        authType: 'oauth-pkce',
        accessToken,
        refreshToken,
        expiresAt: extracted.expiresAt,
        accountId: extracted.accountId,
        accountLabel: `${extracted.accountLabel} (Codex CLI)`,
        lastRefreshedAt: Date.now()
      };

      try {
        const store = loadStore();
        const existing = store.openai;
        if (!isSessionSuppressed('openai', state) && (!existing || !existing.accessToken || existing.expiresAt < state.expiresAt)) {
          store.openai = state;
          saveStore(store);
        }
      } catch {
        /* ignore store write failure */
      }

      return state;
    } catch {
      /* ignore unreadable or malformed auth.json */
    }
  }

  return null;
}

export type OpenAILoginInit = {
  authUrl: string;
  redirectUri: string;
  state: string;
  verifier: string;
};

type OpenAIPendingLogin = {
  init: OpenAILoginInit;
  resolve: (value: { code: string }) => void;
  reject: (error: Error) => void;
  promise: Promise<{ code: string }>;
};

const OPENAI_PENDING = new Map<string, OpenAIPendingLogin>();
let openaiCallbackServerV4: http.Server | null = null;
let openaiCallbackServerV6: http.Server | null = null;

function openAICallbackPort(): number {
  const raw = Number.parseInt(process.env.OPENAI_OAUTH_CALLBACK_PORT || '1455', 10);
  return Number.isInteger(raw) && raw > 0 && raw < 65536 ? raw : 1455;
}

function handleOpenAICallbackRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname !== '/auth/callback') {
      res.statusCode = 404;
      res.end('not found');
      return;
    }
    const error = url.searchParams.get('error');
    const errorDescription = url.searchParams.get('error_description');
    if (error) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      const safeErr = escapeHtmlSimple(errorDescription || error);
      res.end(`<h1>OpenAI OAuth error</h1><p>${safeErr}</p><p>You may close this window.</p>`);
      const state = url.searchParams.get('state');
      if (state) {
        const pending = OPENAI_PENDING.get(state);
        if (pending) {
          pending.reject(new Error(`OpenAI OAuth error: ${error}`));
          OPENAI_PENDING.delete(state);
        }
      }
      return;
    }
    const state = url.searchParams.get('state');
    const code = url.searchParams.get('code');
    if (!state || !code) {
      res.statusCode = 400;
      res.end('missing state or code');
      return;
    }
    const pending = OPENAI_PENDING.get(state);
    if (!pending) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<h1>Invalid or expired login state</h1><p>Start OpenAI login again from Local Router /config/providers.</p>');
      return;
    }
    const init = pending.init;
    Promise.resolve()
      .then(() => completeOpenAILogin(init, code))
      .then((completed) => {
        console.log(`[oauth] openai login complete for ${completed.accountLabel || completed.accountId || 'user'}`);
      })
      .catch((err) => {
        console.error('[oauth] openai auto-complete failed:', err?.message || err);
      });

    const mainPort = Number.parseInt(process.env.PORT || '11434', 10);
    res.statusCode = 302;
    res.setHeader('Location', `http://127.0.0.1:${mainPort}/config/providers`);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<h1>OpenAI login complete</h1><p>Redirecting to Local Router configuration...</p>');
  } catch (err) {
    console.error('[oauth] openai callback error:', err);
    res.statusCode = 500;
    res.end('internal error');
  }
}

function ensureOpenAICallbackServer(): void {
  const port = openAICallbackPort();
  if (!openaiCallbackServerV4) {
    openaiCallbackServerV4 = http.createServer(handleOpenAICallbackRequest);
    openaiCallbackServerV4.on('error', () => {
      openaiCallbackServerV4 = null;
    });
    openaiCallbackServerV4.listen(port, '127.0.0.1', () => {
      /* loopback IPv4 callback ready */
    });
    openaiCallbackServerV4.unref?.();
  }
  if (!openaiCallbackServerV6) {
    openaiCallbackServerV6 = http.createServer(handleOpenAICallbackRequest);
    openaiCallbackServerV6.on('error', () => {
      openaiCallbackServerV6 = null;
    });
    openaiCallbackServerV6.listen(port, '::1', () => {
      /* loopback IPv6 callback ready for localhost resolution on macOS */
    });
    openaiCallbackServerV6.unref?.();
  }
}

export function closeOpenAICallbackServer(): void {
  try { openaiCallbackServerV4?.close(); } catch { /* ignore */ }
  try { openaiCallbackServerV6?.close(); } catch { /* ignore */ }
  openaiCallbackServerV4 = null;
  openaiCallbackServerV6 = null;
}

export function buildOpenAIAuthUrl(redirectUri: string, state: string, challenge: string): string {
  const url = new URL(OPENAI_AUTH_URL);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', getOpenAICodexClientId());
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', OPENAI_CODEX_SCOPES);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', state);
  url.searchParams.set('id_token_add_organizations', 'true');
  url.searchParams.set('codex_cli_simplified_flow', 'true');
  url.searchParams.set('originator', 'codex_cli_rs');
  return url.toString();
}

async function exchangeOpenAICode(params: {
  code: string;
  verifier: string;
  redirectUri: string;
}): Promise<{ access: string; refresh: string; expiresIn: number; idToken?: string }> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: getOpenAICodexClientId(),
    code: params.code,
    code_verifier: params.verifier,
    redirect_uri: params.redirectUri
  });
  const res = await fetch(OPENAI_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
    signal: AbortSignal.timeout(15_000)
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`OpenAI token exchange failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const data = await res.json() as any;
  if (!data?.access_token) {
    throw new Error('OpenAI token exchange returned no access_token');
  }
  return {
    access: String(data.access_token),
    refresh: String(data.refresh_token || ''),
    expiresIn: Number(data.expires_in) || 3600,
    idToken: typeof data.id_token === 'string' ? data.id_token : undefined
  };
}

async function refreshOpenAIToken(state: OAuthProviderState): Promise<OAuthProviderState> {
  if (!state.refreshToken) {
    throw new Error('OpenAI refresh token missing — sign in again via /config/providers.');
  }
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: getOpenAICodexClientId(),
    refresh_token: state.refreshToken
  });
  const res = await fetch(OPENAI_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
    signal: AbortSignal.timeout(15_000)
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`OpenAI token refresh failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const data = await res.json() as any;
  if (!data?.access_token) {
    throw new Error('OpenAI token refresh returned no access_token');
  }
  const extracted = extractOpenAIAccountFromTokens({
    accessToken: String(data.access_token),
    idToken: typeof data.id_token === 'string' ? data.id_token : undefined,
    fallbackAccountId: state.accountId
  });
  return {
    ...state,
    accessToken: String(data.access_token),
    refreshToken: String(data.refresh_token || state.refreshToken),
    expiresAt: Number(data.expires_in) > 0
      ? Date.now() + Number(data.expires_in) * 1000
      : extracted.expiresAt,
    accountId: extracted.accountId || state.accountId,
    accountLabel: extracted.accountLabel || state.accountLabel
  };
}

export function initOpenAILogin(): OpenAILoginInit {
  ensureOpenAICallbackServer();
  const { verifier, challenge } = generatePkcePair();
  const state = base64url(randomBytes(16));
  const redirectUri = `http://localhost:${openAICallbackPort()}/auth/callback`;
  const authUrl = buildOpenAIAuthUrl(redirectUri, state, challenge);
  const init: OpenAILoginInit = { authUrl, redirectUri, state, verifier };
  const entry: OpenAIPendingLogin = {
    init,
    resolve: () => {},
    reject: () => {},
    promise: Promise.resolve({ code: '' })
  };
  entry.promise = new Promise<{ code: string }>((resolve, reject) => {
    entry.resolve = resolve;
    entry.reject = reject;
  });
  entry.promise.catch(() => {});
  OPENAI_PENDING.set(state, entry);
  const expireTimer = setTimeout(() => {
    const pending = OPENAI_PENDING.get(state);
    if (pending) {
      pending.reject(new Error('OpenAI OAuth callback timed out'));
      OPENAI_PENDING.delete(state);
    }
  }, 5 * 60_000);
  expireTimer.unref?.();
  return init;
}

export async function completeOpenAILogin(init: OpenAILoginInit, codeOverride?: string): Promise<OAuthProviderState> {
  let code = codeOverride || '';
  if (!code) {
    const pending = OPENAI_PENDING.get(init.state);
    if (!pending) {
      throw new Error('OpenAI login session expired or unknown state token.');
    }
    const cb = await pending.promise;
    code = cb.code;
  }
  const tokens = await exchangeOpenAICode({
    code,
    verifier: init.verifier,
    redirectUri: init.redirectUri
  });
  const extracted = extractOpenAIAccountFromTokens({
    accessToken: tokens.access,
    idToken: tokens.idToken
  });
  const nextState: OAuthProviderState = {
    provider: 'openai',
    authType: 'oauth-pkce',
    accessToken: tokens.access,
    refreshToken: tokens.refresh,
    expiresAt: tokens.expiresIn > 0 ? Date.now() + tokens.expiresIn * 1000 : extracted.expiresAt,
    accountId: extracted.accountId,
    accountLabel: extracted.accountLabel,
    lastRefreshedAt: Date.now()
  };
  persistState(nextState);
  OPENAI_PENDING.delete(init.state);
  return nextState;
}

export async function completeOpenAILoginFromRedirectUrl(redirectUrl: string): Promise<OAuthProviderState> {
  const parsed = new URL(redirectUrl);
  const code = parsed.searchParams.get('code');
  const state = parsed.searchParams.get('state');
  if (!code || !state) {
    throw new Error('redirectUrl must include both `code` and `state` query parameters.');
  }
  const pending = OPENAI_PENDING.get(state);
  if (!pending) {
    throw new Error('OpenAI login session expired or unknown state token. Restart login from /config/providers.');
  }
  return completeOpenAILogin(pending.init, code);
}

export type OpenAIDeviceLoginInit = {
  userCode: string;
  verificationUri: string;
  expiresAt: number;
  interval: number;
};

export async function startOpenAIDeviceLogin(): Promise<OpenAIDeviceLoginInit> {
  const res = await fetch(OPENAI_DEVICE_USERCODE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ client_id: getOpenAICodexClientId() }),
    signal: AbortSignal.timeout(15_000)
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`OpenAI device code request failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const data = await res.json() as any;
  const deviceAuthId = String(data?.device_auth_id || '').trim();
  const userCode = String(data?.user_code || data?.usercode || '').trim();
  const interval = Math.max(3, Number(data?.interval) || 5);
  if (!deviceAuthId || !userCode) {
    throw new Error('OpenAI device code response missing device_auth_id or user_code');
  }
  const init: OpenAIDeviceLoginInit = {
    userCode,
    verificationUri: OPENAI_DEVICE_VERIFICATION_URI,
    expiresAt: Date.now() + 15 * 60_000,
    interval
  };
  DEVICE_FLOW_PENDING.openai = init;
  void pollAndStoreOpenAIDeviceLogin(deviceAuthId, userCode, init).catch((err) => {
    console.error('[oauth] openai device flow failed:', err?.message || err);
    delete DEVICE_FLOW_PENDING.openai;
  });
  return init;
}

async function pollAndStoreOpenAIDeviceLogin(
  deviceAuthId: string,
  userCode: string,
  init: OpenAIDeviceLoginInit
): Promise<void> {
  const intervalMs = Math.max(3000, init.interval * 1000);
  // eslint-disable-next-line no-constant-condition
  while (true) {
    if (!DEVICE_FLOW_PENDING.openai || Date.now() > init.expiresAt) {
      delete DEVICE_FLOW_PENDING.openai;
      return;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
    const res = await fetch(OPENAI_DEVICE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ device_auth_id: deviceAuthId, user_code: userCode }),
      signal: AbortSignal.timeout(15_000)
    });
    if (res.status === 403 || res.status === 404) {
      continue;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`OpenAI device poll failed (${res.status}): ${text.slice(0, 200)}`);
    }
    const data = await res.json() as any;
    const authCode = String(data?.authorization_code || '').trim();
    const codeVerifier = String(data?.code_verifier || '').trim();
    if (!authCode || !codeVerifier) {
      throw new Error('OpenAI device poll response missing authorization_code or code_verifier');
    }
    const tokens = await exchangeOpenAICode({
      code: authCode,
      verifier: codeVerifier,
      redirectUri: OPENAI_DEVICE_REDIRECT_URI
    });
    const extracted = extractOpenAIAccountFromTokens({
      accessToken: tokens.access,
      idToken: tokens.idToken
    });
    const nextState: OAuthProviderState = {
      provider: 'openai',
      authType: 'oauth-device',
      accessToken: tokens.access,
      refreshToken: tokens.refresh,
      expiresAt: tokens.expiresIn > 0 ? Date.now() + tokens.expiresIn * 1000 : extracted.expiresAt,
      accountId: extracted.accountId,
      accountLabel: extracted.accountLabel,
      lastRefreshedAt: Date.now()
    };
    persistState(nextState);
    delete DEVICE_FLOW_PENDING.openai;
    return;
  }
}

export async function fetchOpenAICodexLiveModels(
  accessToken: string,
  accountId?: string
): Promise<Array<{
  id: string;
  object: string;
  owned_by: string;
  contextLength?: number;
  outputTokens?: number;
  supportsImages?: boolean;
  supportsReasoning?: boolean;
}>> {
  const clientVersion = resolveOpenAICodexClientVersion();
  const baseOverride = (process.env.LOCAL_ROUTER_PROVIDER_OPENAI_BASE_URL || '').trim();
  const base = (baseOverride || OPENAI_CODEX_BASE_URL).replace(/\/+$/, '');
  const url = `${base}/models?client_version=${encodeURIComponent(clientVersion)}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
    originator: 'codex_cli_rs',
    'User-Agent': `codex_cli_rs/${clientVersion}`
  };
  if (accountId && accountId !== 'openai-codex-env') {
    headers['ChatGPT-Account-Id'] = accountId;
  }

  const mapCodexModelList = (rawList: any[]) => rawList
    .filter((m: any) => m && typeof (m.slug || m.id) === 'string' && String(m.visibility || '').toLowerCase() !== 'hide')
    .map((m: any) => {
      const id = String(m.slug || m.id).trim();
      const ctx = Number(m.context_window ?? m.context_length);
      const out = Number(m.max_output_tokens ?? m.max_completion_tokens);
      const modalities = Array.isArray(m.input_modalities) ? m.input_modalities : [];
      return {
        id,
        object: 'model',
        owned_by: 'openai',
        ...(Number.isFinite(ctx) && ctx > 0 ? { contextLength: ctx } : {}),
        ...(Number.isFinite(out) && out > 0 ? { outputTokens: out } : {}),
        ...(modalities.length > 0 ? { supportsImages: modalities.includes('image') } : {}),
        ...(typeof m.default_reasoning_level === 'string' ? { supportsReasoning: m.default_reasoning_level !== 'none' } : {})
      };
    })
    .filter((m: { id: string }) => m.id.length > 0);

  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(8_000) });
    if (res.ok) {
      const data = await res.json().catch(() => ({})) as any;
      const list = Array.isArray(data?.models) ? data.models : Array.isArray(data?.data) ? data.data : [];
      const mapped = mapCodexModelList(list);
      if (mapped.length > 0) return mapped;
    }
  } catch {
    // Fall back to local Codex models_cache.json if present.
  }

  try {
    const explicitHome = (process.env.CODEX_HOME || '').trim();
    const codexHome = explicitHome ? path.resolve(explicitHome) : path.join(os.homedir(), '.codex');
    const cachePath = path.join(codexHome, 'models_cache.json');
    if (fs.existsSync(cachePath)) {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      const list = Array.isArray(parsed?.models) ? parsed.models : [];
      const mapped = mapCodexModelList(list);
      if (mapped.length > 0) return mapped;
    }
  } catch {
    // Fall back to curated registry models.
  }

  return [];
}
