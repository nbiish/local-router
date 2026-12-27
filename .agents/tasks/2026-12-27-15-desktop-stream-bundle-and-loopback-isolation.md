# Task: Fix Desktop Bundle Streaming Crash, Loopback Tier Isolation, and Fallback Recovery (v1.2.19)

- **Branch:** `fix/desktop-stream-bundle-and-loopback-isolation`
- **Plan:** `.agents/plans/2026-12-27-15-desktop-stream-bundle-and-loopback-isolation.md`
- **Status:** Ready for PR & release
- **Scope:**
  - `src/index.ts`, `src/routes/config-api.ts`, `src/decisions/routes.ts`, `src/pqc-entitlement.ts`: Switched Express `Request`/`Response`/`NextFunction` imports to `import type`, changed all Web Fetch `new Response(...)` calls to `new globalThis.Response(...)`, added immediate client-disconnect abort in `executeFallbackRoute`, and separated pre-cloud-sync backup logging from empty-chain warnings.
  - `scripts/bundle-desktop-server.mjs`: Added fail-closed post-bundle verification rejecting any `express.(Response|Request)` runtime reference in `local-router-server.cjs`.
  - `src/inbound-auth.ts`, `src/pqc-entitlement.ts`: Fast-pathed `resolvePresentedScopedKeyAttribution()` so normal loopback requests without `lrk_tm_`/`lrk_sk_` execute zero Pro/Business lease disk reads or `ml_dsa65.verify()` calls; added stat+mtime+machineHash+15s-window lease evaluation cache invalidated on lease writes/unpair.
  - `src/usage-policy.ts`: Fixed `parseResetHeaders()` to recognize 13-digit epoch-millisecond `x-ratelimit-reset` headers (e.g., OpenRouter) and clamp header cooldowns to 24h max so free/subscription models recover dynamically.
  - `tests/desktop-bundle-smoke.test.mjs`, `tests/usage-policy.test.mjs`, `tests/inbound-auth.test.mjs`: Added desktop-bundle streaming SSE regression test (wired into `npm test`), epoch-ms cooldown tests, and loopback zero-interference isolation tests.
  - Bumped release version to `1.2.19`.
- **Verification:** `npm run build` (`tsc`) exited 0; 81/81 targeted tests passed (including `tests/desktop-bundle-smoke.test.mjs` running the real esbuild `local-router-server.cjs` with `stream: true` SSE through `local-router/fallback-models`).
