# Fix Desktop Bundle Streaming Crash, Loopback Tier Isolation, and Fallback Recovery (v1.2.19)

## Objective
Fix four bugs causing streaming agent stalls and degraded fallback recovery in Local Router Desktop:
1. **Desktop bundle `import_express.Response` crash (`src/index.ts`, `src/routes/config-api.ts`, `src/decisions/routes.ts`, `src/pqc-entitlement.ts`, `scripts/bundle-desktop-server.mjs`):**
   - Switch Express type imports to `import type { Request, Response, NextFunction } from 'express'` and construct Web Fetch `Response` via `new globalThis.Response(...)` everywhere so `esbuild` never compiles `new Response(...)` into `new import_express.Response(...)`.
   - Add a fail-closed post-bundle guard in `scripts/bundle-desktop-server.mjs` rejecting any `import_express.(Response|Request)` in the output CJS bundle.
   - Add `tests/desktop-bundle-smoke.test.mjs` wired into `npm test` to build `local-router-server.cjs` and run a real `stream: true` SSE `/v1/chat/completions` through `local-router/fallback-models`.
2. **Pro/Business zero-interference on normal loopback usage (`src/inbound-auth.ts`, `src/pqc-entitlement.ts`):**
   - Fast-path `resolvePresentedScopedKeyAttribution()` to check `presentedAccessKey(req)` for `/^lrk_(?:tm|sk)_/i` FIRST; return `null` immediately for all normal loopback requests with zero disk I/O and zero `ml_dsa65.verify()`.
   - Add a stat+mtime+machineHash+15s-window verification cache in `evaluateAccountLeaseStatus()` (invalidated on `savePersistedAccountLease` / `unpairLocalAccount`) so even remote Business traffic and dashboard polls never block the event loop.
3. **Dynamic fallback recovery & client-disconnect abort (`src/usage-policy.ts`, `src/index.ts`):**
   - Fix `parseResetHeaders()` to recognize 13-digit epoch-millisecond `x-ratelimit-reset` headers (e.g., OpenRouter) and clamp parsed header cooldowns to 24h max so free/subscription providers never park permanently.
   - Abort fallback stages and retry sleeps immediately when the client disconnects (`res.on('close')` before `res.writableEnded`) so timed-out harnesses never keep burning upstream attempts.
4. **Cloud-sync backup log hygiene (`src/index.ts`):**
   - Pass an explicit reason to `snapshotFallbackChainBackup()` so normal pre-cloud-sync backups do not emit false `"Empty system chain write detected"` warnings.
5. **Release `v1.2.19`.**

## Threat Model
We are protecting local loopback inference reliability, fail-closed remote authentication (`lrk_`, `lrk_tm_`, `lrk_sk_`), and ML-DSA-65 lease verification integrity. Fast-pathing loopback requests without `lrk_tm_`/`lrk_sk_` changes zero public-request security checks (public requests still always evaluate full lease + key-hash verification). Lease caching keys on file `mtimeMs:size`, `machineIdHash`, `configDir`, `requireLease`, and a 15-second expiry window, and invalidates immediately on every local lease save/unpair, preserving instant revocation on lease refresh.

## Verification Plan
- `npm run build`
- `node --test tests/desktop-bundle-smoke.test.mjs tests/usage-policy.test.mjs tests/inbound-auth.test.mjs tests/inbound-auth.integration.test.mjs tests/team-scoped-subkeys.test.mjs tests/pqc-entitlement.test.mjs tests/bridge-tunnel.test.mjs`
- Full GitHub Actions CI green across Ubuntu/macOS/Windows + OpSec + License Guard
- Release `v1.2.19`, install signed `/Applications/Local Router.app` `v1.2.19`, clean up duplicate processes/orphan `cloudflared`, and prove live `stream: true` `local-router/fallback-models` inference & recovery on `http://127.0.0.1:11434`.
