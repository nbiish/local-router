---
task_format: ainish/task/v1
slug: pqc-fallback-cloud-sync-and-reset-fix
date: 2026-12-19
status: done
branch: feat/pqc-fallback-cloud-sync-and-reset-fix
plan: .agents/plans/2026-12-19-02-pqc-fallback-cloud-sync-and-reset-fix.md
---

# Task: Fix `fallback-models` Resets & Ship Built-In PQC Multi-Device Cloud Sync

## Threat Model
- **Assets:** Shared `fallback-models` chain ordering across connected machines under a user's account, per-machine PQC identities and API keys, and tier quota integrity (Free / Pro / Business).
- **Adversaries / Failure Modes:** Unserialized UI saves reverting reorder edits; boot/watcher pruning erasing saved steps; server reading plaintext model chains; key-substitution on recipient ML-KEM-768 keys; revoked device retaining access to future updates; empty fresh machine overwriting an account's configured chain.
- **Controls:** Monotonic `fallbackMeta` (`updatedAt`, `revision`, `originDeviceId`); single-flight UI save queue with `fallbackEditGen`/`fallbackLoadSeq` guards and `/api/fallback-chain/reorder`; non-destructive boot/watcher handling; hybrid FIPS 203 ML-KEM-768 + AES-256-GCM multi-recipient envelopes (`local-router-sync-envelope/v1`) pinned to `devicePubHash` and `accountId`; empty-chain guard; backup snapshots before remote apply; tier quota enforcement.

## Summary of Changes
- Added `src/fallback-cloud-sync.ts` and `FallbackSyncMeta` in `src/config-persistence.ts`.
- Updated `src/index.ts` (monotonic metadata, non-destructive unresolved-step retention, loop-free watcher, split-brain detection, background sync loop) and `src/routes/config-api.ts` (`/api/pqc/custody`, `/api/account/sync/{status,settings,now,push,pull}`).
- Fixed UI auto-save race in `src/ui/pages/layout.ts` and added product-facing PQC custody & Fallback Sync panels in `src/ui/pages/account.ts` and `src/ui/pages/fallback.ts`.
- Added `tests/fallback-cloud-sync.test.mjs` and wired into `package.json`.
- Companion PR `nbiish/local-router-dot-com#30` exposes `ml_kem_pub_b64 AS mlKemPublicKey` in `GET /api/v1/devices` and backfills on lease renewal.

## Verification Evidence
- `npm run build` — PASS.
- 36/36 targeted tests PASS (`fallback-cloud-sync`, `fallback-config-bundle`, `fallback-persist-edits`, `fallback-single-source`, `pqc-entitlement`, `ui-page-scripts-parse`, `opsec-ci`).
- `local-router-dot-com` `npm test` — 123/123 PASS.
