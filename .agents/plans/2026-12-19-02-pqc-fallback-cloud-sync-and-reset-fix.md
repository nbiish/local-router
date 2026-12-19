---
plan_format: ainish/plan/v1
slug: pqc-fallback-cloud-sync-and-reset-fix
date: 2026-12-19
status: done
branch: feat/pqc-fallback-cloud-sync-and-reset-fix
worktree: ../local-router-fallback-sync
task_record: .agents/tasks/2026-12-19-02-pqc-fallback-cloud-sync-and-reset-fix.md
operator: antigravity
---

# Plan: Fix `fallback-models` Resets & Ship Built-In PQC Multi-Device Cloud Sync

## 1. Problem

1. Operators see `fallback-models` resetting after reordering/saving due to three verified bugs:
   - Unserialized UI auto-saves in `src/ui/pages/layout.ts` where rapid drag/toggle edits trigger concurrent `POST /api/fallback-models` + `loadFallbackRoutes()` responses that can overwrite newer orders.
   - Destructive boot/watcher pruning in `src/index.ts` (`applyRouterSettingsToStore()` + `watchRouterSettingsFile()`), which permanently drops steps not currently resolvable in the local catalog and echoes the pruned chain back to disk.
   - Split-brain `router-settings.json` files between a git checkout build (`<checkout>/router-settings.json`) and a packaged desktop build (`~/.config/local-router/router-settings.json`) with no runtime drift warning.
2. Connected machines under a user's account have no encrypted, tier-aware cloud sync for `fallback-models` using the most recently updated machine, and Local Router exposes no built-in product-facing PQC custody + sync status/control surface for end users (separate from any developer's personal `ainish-coder` vault).

## 2. Anchor Facts

- `local-router-dot-com` already implements `GET/PUT /api/v1/sync/config` (`sync_blobs` D1 table, `free`: 3 blobs / 64 KiB / 3 devices; `pro`: 50 / 256 KiB / 10; `business`: 250 / 1 MiB / 50) and `account_devices.ml_kem_pub_b64` — established from `local-router-dot-com/functions/api/v1/sync/config/index.js`, `lib/tiers.js`, and `functions/api/v1/devices/pair.js`.
- `GET /api/v1/devices` in `local-router-dot-com` currently selects `device_pub_hash` but omits `ml_kem_pub_b64`; adding `ml_kem_pub_b64 AS mlKemPublicKey` (with backward-compatible fallback) lets paired devices discover sibling FIPS 203 ML-KEM-768 public keys securely.
- `local-router` already has `DevicePqcIdentity` (FIPS 203 ML-KEM-768), `pqcBindingHash` (`pqc3:...`), and ML-DSA-65-signed `AppEntitlementLease` in `src/pqc-entitlement.ts`.

## 3. Architecture & Threat Model

### Hybrid PQC Multi-Recipient Envelope (`local-router-sync-envelope/v1`)
- **Zero plaintext on server:** Plaintext is strictly credential-free `local-router-fallback-sync/v1` JSON (`{ schema, revision, updatedAt, originDeviceId, fallbackModelsText, routes }`). API keys, OAuth tokens, and discovery caches never enter this blob.
- **Per-device FIPS 203 ML-KEM-768 wrapping (no extra passphrase):**
  - Fresh 256-bit `CEK` + 12-byte AES-256-GCM `nonce` + 16-byte `salt` encrypt the payload once with AAD `local-router-sync-v1|<accountId>|fallback-models-v1|<revision>`.
  - For every active non-revoked paired device on the account whose `mlKemPublicKey` passes structural FIPS 203 validation **and** matches its `devicePubHash` (prevents key-substitution by a compromised server), `ml_kem768.encapsulate()` wraps `CEK` under a SHA3-256-derived wrap key with recipient-pinned AAD.
  - Revoking a device excludes it from all subsequent pushes automatically (forward-safe).
- **Tier fit:** Stored under each writing device's own `deviceId` with `name = "fallback-models-v1"`, `kind = "config"` (0 extra device slots; ~7 KB for 3 free-tier devices vs 64 KiB cap). Fails closed when `entitlements.cloudSync === false`, lease expired/revoked, or blob exceeds `maxBlobBytes`.
- **Deterministic LWW conflict resolution:** Winner chosen by `(updatedAt epoch ms desc, revision desc, originDeviceId asc)`. Empty-chain guard: an empty unauthored chain (`0 steps, revision === 0`) never overwrites a non-empty account chain. Every remote apply snapshots the previous local chain first.

### Built-In Product PQC Custody
- Expose a standalone Local Router PQC custody & sync status view (`GET /api/pqc/custody`, `GET /api/account/sync/status`, `POST /api/account/sync/now`, `POST /api/account/sync/push`, `POST /api/account/sync/pull`, `PUT /api/account/sync/settings`) and UI panel on `/config/account` + `/config/fallback` so end users manage their device ML-KEM-768 identity, personal API key custody, tier quotas, and cross-machine fallback sync without needing `ainish-coder`.

## 4. Todos

- [x] **T1** `local-router-dot-com`: expose `ml_kem_pub_b64 AS mlKemPublicKey` in `GET /api/v1/devices` and backfill on `POST /api/v1/devices/lease`, verify tests, open PR.
- [x] **T2** `local-router`: fix all 3 local `fallback-models` reset bugs (`fallbackMeta` monotonic metadata, serialized UI saves + `/api/fallback-chain/reorder`, non-destructive unresolved step preservation, split-brain path detection).
- [x] **T3** `local-router`: implement `src/fallback-cloud-sync.ts` (ML-KEM-768 multi-recipient envelope, LWW merge, empty-chain guard, tier quota enforcement, optional personal key-store cloud backup `kind: 'keys'`, background periodic + save-triggered sync) and wire API routes into `src/routes/config-api.ts` + boot in `src/index.ts`.
- [x] **T4** `local-router`: add product-facing PQC custody & Fallback Sync controls in `src/ui/pages/account.ts` and `src/ui/pages/fallback.ts`.
- [x] **T5** Add focused tests (`tests/fallback-cloud-sync.test.mjs`, `tests/fallback-reset-guards.test.mjs`), run full build + targeted tests + OpSec/CI gates, open PRs, and verify CI green.

## 5. Constraints

- Never commit personal Modal endpoints, emails, local paths, or secrets (all tests use synthetic data).
- Keep diffs scoped; do not disturb existing provider routing or `AGENTS.md`.
- Deliver via PRs on both repos; wait for green CI before merging.
