# TASK: Wave 2 — Fallback Recovery, WAN-Offline Fast-Circuit, Subscription Policy & Cloud Sync

- **Date:** 2027-01-02 (UTC 08)
- **Plan:** `.agents/plans/2027-01-02-05-masters-council-5-wave-plan.md`
- **Branch:** `feat/wave-2-fallback-recovery-and-sync`
- **Status:** done (PR opening)

## Verification
- `npm run build` (`tsc`): PASS
- Targeted Wave 2 + regression suites (8 files, 79 tests): 79/79 PASS
- `npm run build:desktop-server`: PASS (3.25 MB, v1.2.31)
- `node scripts/check-english-only.mjs`: PASS
- `npm run opsec:check`: PASS (0 active findings across 21 rules)

## Changes
- Added unified 1-click recovery endpoint `POST /api/health/member-action` (`retry_now`, `clear_streak` with durable `clearedAt` watermark, `disable` with non-empty enabled-chain guard) in `src/routes/config-api.ts` + `src/health-registry.ts` + `src/trajectories.ts`.
- Fixed `healthRegistry.recordOutcome()` so non-evidence `proxy_runtime` / `empty_completion` failures return before mutating `lastFailureAt`, `failingSince`, or `history`; updated `clearProvider()`/`clearAllParks()` to also clear `permanentFailures`.
- Added 12s WAN-offline fast-circuit (`isWanOfflineError`, `isLocalBackendProvider`, `noteWanOfflineIfApplicable`, `getWanOfflineStatus`, `resetWanOfflineCircuit`) in `src/index.ts`, strictly scoped to `ENOTFOUND`/`EAI_AGAIN`/`ENETUNREACH`/`EHOSTUNREACH` and never blocking `local` backends (`ollama`, `llama-cpp`, `unsloth`).
- Preserved built-in `reprobeMinutes`/`maxReprobeMinutes` (capped at `windowMinutes`) when overriding rolling subscription providers in `src/usage-policy-table.ts`.
- Extended `src/fallback-config-bundle.ts` and `src/fallback-cloud-sync.ts` (+ `src/index.ts` & `src/routes/config-api.ts` import/sync handlers) to round-trip `providerSubscriptionLimits` while stripping free-text `note` before cloud encryption.
- Wired 1-click **Retry Now / Clear Streak / Disable** buttons into `/config/trajectories`, **Retry Now** + 30s live countdown ticker + `Sub · Xh`/`Cooldown` legend chips into `/config/fallback`, and error rollback + explicit range validation + safe data-attribute lookup into `saveProviderSubscriptionLimit` in `src/ui/pages/layout.ts` & `src/ui/pages/fallback.ts`.
- Added comprehensive Wave 2 unit + integration + VM tests in `tests/wave2-recovery-and-sync.test.mjs`.
