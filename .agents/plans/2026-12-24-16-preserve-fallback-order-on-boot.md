---
plan_format: ainish/plan/v1
slug: preserve-fallback-order-on-boot
date: 2026-12-24
status: implementing
branch: fix/preserve-fallback-order-on-boot
worktree: ../local-router-worktrees/fix-preserve-fallback-order-on-boot
task_record: .agents/tasks/2026-12-24-16-preserve-fallback-order-on-boot.md
operator: antigravity
---

# Plan: Preserve operator fallback-models order across restarts, sync, and desktop bundle PQC resolution

## 1. Problem

After updating and restarting Local Router, the operator's saved `fallback-models` chain was
silently overwritten and pushed to multi-device cloud sync in a different order than the one
saved, and the packaged desktop server bundle could not locate `pqc-secrets` to load stored
provider keys. Every paired machine — whether or not another device is selected as Primary for
`inference.local-router.com/v1` — must keep the exact authored and synced `fallback-models` order
across restarts, exports, and updates, and packaged desktop installs must resolve `pqc-secrets`
reliably so configured provider keys stay loaded.

## 2. Anchor Facts

- `normalizeRoutingTierOrder()` (`src/index.ts:4531-4618`), called on every boot from
  `migratePersistedRoutingConfig()` (`src/index.ts:6325`), re-sorts every fallback route with
  `orderChainByCostThenCapability()` and calls `persistFallbackModels()` without
  `{ bumpMeta: false, skipCloudPush: true }`, overwriting `router-settings.json`, bumping
  `fallbackMeta.revision`/`updatedAt`, and auto-pushing the reordered chain to PQC cloud sync —
  established from `src/index.ts` and live `/api/router-settings` + `/api/account/sync/status`.
- `GET /api/config/fallback/export` (`src/routes/config-api.ts:1835`) reads `loadRouterSettings()`
  directly from disk rather than building from live `fallbackModelStore` like `GET /api/router-settings`
  and `runFallbackCloudSync` — established from `src/routes/config-api.ts`.
- `getPqcBinPath()` (`src/index.ts:5130-5148`) checks only `path.resolve(__dirname, '..', 'bin')`
  and `path.resolve(process.cwd(), 'bin')`, failing with `"pqc-secrets binary not found"` when
  running the packaged desktop bundle (`local-router-server.cjs` inside the app resource directory),
  leaving provider keys unloaded — established from `src/index.ts` and live `GET /api/pqc/status`.
- `cloudSync` in `src/fallback-cloud-sync.ts` and `src/pqc-entitlement.ts` already encrypts and
  syncs `fallback-models-v1` to all verified paired devices independently of Primary inference
  selection; the corruption occurred because boot-time tier reordering mutated local chains and
  bumped LWW timestamps before cloud sync ran — established from `src/fallback-cloud-sync.ts`.

## 3. Plan

### Goals

- Operator-authored and cloud-synced `fallback-models` orders survive restarts, app updates, and
  multi-device sync verbatim — never silently reordered by provider tier at boot.
- Boot-time hygiene migrations (`normalizeRoutingTierOrder`, `migratePersistedRoutingConfig`,
  `migrateGatewayFallbackMiniMax`, `pruneDisallowedOllamaCloudRouting`) never bump `fallbackMeta`
  or trigger unsolicited cloud sync pushes.
- `GET /api/config/fallback/export` exports the live in-memory `fallbackModelStore` state, and the
  Fallback Routes UI `Save Chain` button reliably captures textarea edits and refreshes sync status.
- `getPqcBinPath()` locates `pqc-secrets` on packaged desktop installs via `PQC_SECRETS_BIN`,
  standard user install dirs (`~/.local/bin`, `~/.local/share/local-router/bin`, `~/.cargo/bin`,
  Windows `%LOCALAPPDATA%\local-router\bin`), and `defaultChildPathEnv()` PATH entries.
- Bump release version to `1.2.14` across all 5 version files for cross-platform update delivery.

### Non-goals

- Removing `orderChainByCostThenCapability` or `/api/routing/coverage`'s read-only `suggestedOrder`
  diagnostic (still available for operator inspection, just never silently applied at boot).
- Changing `config-paths.ts` checkout vs machine config resolution rules covered by
  `tests/config-location.test.mjs`.

### Constraints and invariants

- Threat model: `getPqcBinPath()` must only resolve regular files (`isFile()`) from explicit env,
  bundle/repo `bin`, standard user bin paths, or `PATH` — never executing arbitrary relative paths
  from untrusted input. No secrets or personal endpoints may appear in code, tests, logs, or plans.
- `fallback-embedding`'s explicit operator pin (`OpenRouter` before `ZenMux`) stays intact via
  `applyEmbeddingProviderOrderToStore()`.
- All 5 version files (`package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`,
  `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`) must stay in exact lockstep (`1.2.14`).

### Proposed architecture

- Boot path: `loadPersistedRouterSettings()` -> `migratePersistedRoutingConfig()` ->
  `normalizeRoutingTierOrder()` (deduplicate/trim ONLY, preserving exact order; persist hygiene
  edits with `{ bumpMeta: false, skipCloudPush: true }`) -> `startFallbackCloudSyncLoop()` (pulls
  newer remote LWW blob without boot-time local timestamp clobbering).
- Export & UI path: `GET /api/config/fallback/export` shares a live-store builder with
  `GET /api/router-settings`; `saveFallbackRoute()` cancels any pending textarea debounce, parses
  textarea contents cleanly, saves, and refreshes sync status.
- PQC binary resolution: `getPqcBinPath()` searches `PQC_SECRETS_BIN`, repo/bundle `bin`, standard
  user tool dirs (`~/.local/bin`, etc.), and `defaultChildPathEnv()` PATH entries.

### Interfaces and data

- `src/index.ts`:
  - `normalizeRoutingTierOrder()` — deduplicates only; preserves exact authored order.
  - `migratePersistedRoutingConfig()`, `migrateGatewayFallbackMiniMax()`, `pruneDisallowedOllamaCloudRouting()` — persist with `{ bumpMeta: false, skipCloudPush: true }`.
  - `getPqcBinPath()` — exported helper with standard user/PATH fallback resolution; `execPqcBin` checks Python engine relative to resolved binary directory as well as `__dirname/..`.
- `src/routes/config-api.ts`:
  - `GET /api/config/fallback/export` — exports live `fallbackModelStore` + `currentFallbackMeta`.
- `src/ui/pages/layout.ts`:
  - `saveFallbackRoute()` & `candidateDrop()` — cancel textarea debounce, sync textarea edits on save, refresh `loadFallbackSyncStatus()`.
- Version files bumped to `1.2.14`.

### Files and symbols

- `src/index.ts` — `normalizeRoutingTierOrder`, `migratePersistedRoutingConfig`, `migrateGatewayFallbackMiniMax`, `pruneDisallowedOllamaCloudRouting`, `getPqcBinPath`, `execPqcBin`.
- `src/routes/config-api.ts` — `GET /api/config/fallback/export`.
- `src/ui/pages/layout.ts` — `saveFallbackRoute`, `candidateDrop`.
- `tests/fallback-persist-edits.test.mjs` — restart order-preservation, non-bumped metadata, and export consistency tests + `getPqcBinPath` resolution test.
- `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` — version `1.2.14`.

### Alternatives considered

| Alternative | Why rejected |
|---|---|
| Keep auto-reordering at boot behind an opt-out flag | Violates operator intent on every default install and breaks synced chains on restarts. |
| Only disable cloud push during boot reorder | Still silently destroys the operator's saved local order on every restart. |
| Bundle Python/Rust `pqc-secrets` inside the `.cjs` file | Out of scope for a patch fix; searching `~/.local/bin` and `PATH` immediately restores packaged desktop installs on every machine that has `pqc-secrets` installed. |

### Risks and mitigations

| Risk | Mitigation |
|---|---|
| An existing test assumes boot reorders by tier | Verified via `rg`: `tests/fallback-topology.test.mjs` unit-tests `orderChainByCostThenCapability` directly; no integration test expects silent boot reordering. |
| `getPqcBinPath()` resolves a directory named `pqc-secrets` | Guard with `fs.statSync(candidate).isFile()` alongside `fs.accessSync`. |

## 4. Clarifications

### 4.1 Operator-authored order precedence

- **Question:** Should Local Router ever automatically re-sort a user-authored `fallback-models` chain by cost tier at boot?
- **Options:** 1. (Recommended) Never silently reorder authored chains at boot; keep cost ordering as read-only `suggestedOrder` in `/api/routing/coverage`; 2. Auto-sort on boot unless locked.
- **Selected:** 1 — operator explicitly reported that restart overwrote their custom order and requires every connected device to keep the exact saved & synced order.
- **Trade-off accepted:** Chains are executed strictly in the order the operator arranges them; cost suggestions remain inspectable via `/api/routing/coverage`.
- **asked:** operator
- **resolved by:** operator request + `src/index.ts:4531-4618`

## 5. Todos

- [x] **T1** Fix `normalizeRoutingTierOrder()` to deduplicate without reordering and pass `{ bumpMeta: false, skipCloudPush: true }` on boot-time hygiene migrations in `src/index.ts`.
  - from: §3 | done when: a mixed paid/subscription/free custom order survives server restart unchanged with no metadata bump | verify: `npm run build && node --test tests/fallback-persist-edits.test.mjs`
- [x] **T2** Expand `getPqcBinPath()` in `src/pqc-bin-path.ts` (wired into `src/index.ts`) to resolve `pqc-secrets` for packaged desktop bundles (`PQC_SECRETS_BIN`, `~/.local/bin`, standard user dirs, and `PATH`) and append standard tool dirs in `defaultChildPathEnv()`.
  - from: §3 | done when: packaged `local-router-server.cjs` resolves `pqc-secrets` cleanly outside a repo checkout | verify: `npm run build && node --test tests/fallback-persist-edits.test.mjs`
- [x] **T3** Align `GET /api/config/fallback/export` and `POST /api/config/fallback/import` with live `fallbackModelStore` in `src/routes/config-api.ts` and fix UI save/debounce/sync refresh in `src/ui/pages/layout.ts`.
  - from: §3 | done when: export matches live saved chain and UI script parse tests pass | verify: `npm run build && node --test tests/fallback-persist-edits.test.mjs tests/ui-page-scripts-parse.test.mjs`
- [x] **T4** Add regression tests for custom mixed-tier order survival across restarts, export consistency, non-bumped boot metadata, and `getPqcBinPath`; run verification suite, desktop-bundle smoke test, and OpSec gate.
  - from: §3 | done when: targeted suites, full test suite, desktop bundle smoke, `npm run opsec:check`, and `check-english-only` pass | verify: `npm run build && npm run opsec:check`
- [ ] **T5** After operator approval on PR, bump version to `1.2.14` across all 5 version files, merge onto `main`, tag `v1.2.14`, and verify live release + updater manifest.
  - from: §3 | done when: `https://local-router.com/updates/latest.json` and `release.json` serve `1.2.14` | verify: `node scripts/verify-updater-manifest.mjs v1.2.14`

## 6. Verification

- `npm run build` — compiles with 0 errors.
- `node --test tests/fallback-persist-edits.test.mjs tests/fallback-topology.test.mjs tests/fallback-single-source.test.mjs tests/config-location.test.mjs tests/fallback-cloud-sync.test.mjs tests/fallback-route-floor-limits.test.mjs tests/ui-page-scripts-parse.test.mjs` — all pass.
- `npm run opsec:check` and `node scripts/check-english-only.mjs` — pass clean.
- PR CI on GitHub Actions — 8/8 checks green before merge.
- Live release read-back for `v1.2.14` — `latest.json`, `release.json`, and `verify-updater-manifest.mjs v1.2.14` all confirm `1.2.14`.

## 7. Open Decisions

- _(empty)_
