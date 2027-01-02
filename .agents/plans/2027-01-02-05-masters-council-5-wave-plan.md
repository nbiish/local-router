# Plan: Masters Council 5-Wave Hardening & Reliability Execution (Wave 1 Active)

- **Date:** 2027-01-02 (UTC 05)
- **Base:** `origin/main` (`4a23c99`)
- **Branch (Wave 1):** `fix/wave-1-ci-and-loopback-security` (merged via PR #111 `2c2a50e`)
- **Branch (Wave 2):** `feat/wave-2-fallback-recovery-and-sync`
- **Status:** In progress — Wave 2 (Fallback Recovery, WAN-Offline Fast-Circuit & Subscription Sync)

## Threat Model (Wave 1)
- **Assets:** Local operator shell/repo integrity, router settings (`router-settings.json`), PQC vault secret store, and CI test signal integrity.
- **Threats:** (1) Any untrusted webpage visited by the operator can execute loopback CSRF or DNS-rebinding against `127.0.0.1:11434` (`POST /api/apply-update` running `git pull` + `npm install` + `npm run build` without auth/confirmation, or mutating `/api/router-settings` / `/api/provider-subscription-limits`); (2) Tauri webview running with `"csp": null` and `withGlobalTauri: true`; (3) 24 `*.test.mjs` suites (~22% of the test suite) silently omitted from CI, plus `|| npm install` lockfile bypass in CI/release workflows; (4) fail-open removable-volume detection, memory-before-disk mutation race, and missing snapshot/cooldown sync on subscription-limit routes.
- **Worst realistic outcome:** Arbitrary local code execution via cross-origin POST to `/api/apply-update`, or silent regressions shipping to `main` because critical resilience/PQC/health tests never execute in CI.

## Authority & Scope
- Local repo edits inside isolated worktree, local test/build verification, pushing Wave 1 feature branch and opening 1 PR to `main` (operator approves merge).

## 5-Wave Sequence (Approved by Operator)
1. **Wave 1 (this PR):** CI auto-discovery test runner (`scripts/run-tests.mjs`), lockfile enforcement (`npm ci`), loopback `Host` + cross-origin state-changing CSRF rejection (`src/inbound-auth.ts`), `/api/apply-update` opt-in gate, Tauri CSP (`src-tauri/tauri.conf.json`), and PR #109/#110 security & atomicity fixes.
2. **Wave 2 (next PR):** Unified `POST /api/health/member-action`, WAN-offline fast-circuit (scoped to local socket/DNS codes, never blocking `local` backends), `proxy_runtime` clean history, subscription-limit `reprobeMinutes` preservation & bundle/cloud sync, UI rollback/legend polish.
3. **Wave 3 (next PR):** `/api/update-status` build-stamp parity (`runningCommit` vs `checkoutCommit` + `restartRequired`), full split-brain detection/reconcile, unified `daemon-<port>.lock` schema & LaunchAgent/install-path alignment.
4. **Wave 4 (next PR):** Extract inline client JS from `src/ui/pages/layout.ts` to static checked `src/ui/client/dashboard.js` (no bundler), extract pure request-shaping pipeline from `src/index.ts`.
5. **Wave 5 (next PR):** Dead code cleanup (`src/tiers.ts`), `llms.txt` + `.agents/wiki/` refresh behind automated `--context-drift` gate, minisign verification in `verify-updater-manifest.mjs`, and operator-decided Apple Developer ID signing.

## Wave 1 Checklist
- [x] Auto-discovered test runner (`scripts/run-tests.mjs`) covering all `tests/*.test.mjs` with explicit documented allowlist (`NON_CI_TESTS`) and zero-drop guard
- [x] Fix `tests/chain-resilience.test.mjs` (`outcome: 'failed'`) and verify all 24 previously omitted test suites pass
- [x] Remove `|| npm install` lockfile bypass in `.github/workflows/ci.yml` and `.github/workflows/desktop-release.yml`
- [x] Validate loopback `Host` header (DNS rebinding) and reject cross-origin state-changing requests (`POST`/`PUT`/`PATCH`/`DELETE`) with `403` in `src/inbound-auth.ts`
- [x] Gate `POST /api/apply-update` behind explicit opt-in (`LOCAL_ROUTER_ALLOW_SELF_UPDATE=1` + `{ confirm: true }`) and remove silent non-ff `git pull` / `npm install` fallback in `src/update-checker.ts`
- [x] Set strict Tauri CSP in `src-tauri/tauri.conf.json`
- [x] Fail-closed `isMacRemovableVolumePath` on `realpathSync` error; atomic disk-before-memory writes + `lastAppliedSettingsSnapshot` sync + `DELETE` cooldown clearing on `/api/provider-subscription-limits`; inode-aware `pqcBundleStatSig` (including `vault.pqc`)
- [x] Verify full `npm test`, `npm run build:desktop-server`, `npm run opsec:check`, negative CSRF/DNS-rebinding tests, and push Wave 1 PR
