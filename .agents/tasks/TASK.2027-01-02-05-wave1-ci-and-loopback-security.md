# TASK: Wave 1 — CI Auto-Discovery & Loopback/Desktop/PQC Security Hardening

- **Date:** 2027-01-02 (UTC 05)
- **Plan:** `.agents/plans/2027-01-02-05-masters-council-5-wave-plan.md`
- **Branch:** `fix/wave-1-ci-and-loopback-security`
- **Status:** done (PR opening)

## Changes
- Added cross-platform auto-discovery test runner `scripts/run-tests.mjs` (replaces manual 87-file list in `package.json` `test:integration`; fails closed on any uncategorized `.mjs` file or stale allowlist entry; brings 24 previously omitted test suites into CI).
- Fixed `tests/chain-resilience.test.mjs` (`outcome: 'failed'`), `tests/model-variant-metadata.test.mjs` (`Model suffix badges` legend match), and isolated `LOCAL_ROUTER_CONFIG_DIR` in `tests/inbound-auth.test.mjs` key-precedence test for paired machines.
- Removed `|| npm install` lockfile bypass in `.github/workflows/ci.yml` and `.github/workflows/desktop-release.yml`.
- Hardened `src/inbound-auth.ts` with `isAllowedLoopbackHost` (blocks DNS-rebinding `Host` headers on loopback HTTP + WS upgrades with `403`) and cross-origin state-changing CSRF blocking (`POST`/`PUT`/`PATCH`/`DELETE` with untrusted `Origin`, `Origin: null`, or `Sec-Fetch-Site: cross-site` → `403`).
- Gated `POST /api/apply-update` behind `LOCAL_ROUTER_ALLOW_SELF_UPDATE=1` + `{ confirm: true }` and hardened `applyUpdate()` in `src/update-checker.ts` to fail closed on non-ff `git pull` and run `npm ci --prefer-offline`.
- Enabled strict loopback-scoped CSP in `src-tauri/tauri.conf.json`.
- Hardened PR #109/#110 edge cases: fail-closed `isMacRemovableVolumePath` on `realpathSync` error, atomic disk-before-memory writes + `noteAppliedRouterSettings` snapshot sync + `DELETE` cooldown clearing (`clearedParks`) on `/api/provider-subscription-limits`, and inode + `vault.pqc`-aware `pqcBundleStatSig`.
- Added regression tests in `tests/run-tests-discovery.test.mjs`, `tests/inbound-auth.test.mjs`, `tests/inbound-auth.integration.test.mjs`, and `tests/cli-subscription-bridge.test.mjs`.

## Verification
- `npm run build` (`tsc`): PASS
- `npm run build:desktop-server`: PASS
- `node scripts/check-english-only.mjs`: PASS
- `npm run opsec:check`: PASS (0 active findings across 21 rules)
- `npm test` (full auto-discovered 111-file suite): 775 pass, 13 skipped, 1 pre-existing host-only failure in `tests/antigravity-auth-platform-detect.test.mjs:175` (host Cursor session non-JWT token; passes in clean CI). All 24 previously omitted test suites and all new Wave 1 security/discovery tests passed.
