---
task_id: 2026-12-24-23-fallback-telemetry-pqc-traces
date: 2026-12-24
status: done
branch: feat/fallback-telemetry-pqc-traces
worktree: ../local-router-worktrees/feat-fallback-telemetry-pqc-traces
plan: .agents/plans/2026-12-24-23-fallback-telemetry-pqc-traces.md
---

# Task: Implement 2026-12-24 Live Trace Audit Suggestions

## Scope
Implemented all three open suggestions from `2026-12-24-19`:
1. `.agents/suggestions/2026-12-24-19-fallback-degraded-tier2-and-provider-quirks.md`
2. `.agents/suggestions/2026-12-24-19-trajectory-compaction-and-telemetry-gaps.md`
3. `.agents/suggestions/2026-12-24-19-pqc-encrypt-local-traces-and-logs.md`

## Checklist
- [x] T1: Tier-2 degraded fallback fix (`eligible.length === 0 && degraded.length === 0`), fail-fast invalid-model/non-retryable errors on attempt 1, `FreeUsageLimitError` quota classification + 30m default quota cooldown
- [x] T2: `zai-glm-5.4` always-on thinking policy (`["low","high","max"]`, opt-out coerced to `low` with shaping recorded), `cursor-deepseek-v41-flash-1017` alias reconciliation (`v41`↔`v4.1`, `-ultra-fast`), Cursor registry entries & retired ZenMux `z-ai/glm-5.3-free` cleanup, `docs/providers.txt` regenerated
- [x] T3: Fixed `compactLog()` retaining `stage.outbound` spills, bumped `TrajectoryRecord` to schema v4 (`ttftMs`, `tokensPerSecond`, `finishReason`, `chain.fallbackRevision`, `chain.advertisedServingModel`, `chain.pqcBundleLoaded`, `chain.pqcError`), enriched `resolveTrajectoryClient()`, added immediate `permanent_model_error` advisory recommendations in `/api/chain/recommendations`
- [x] T4: Implemented `src/trace-crypto.ts` (FIPS 203 ML-KEM-768 + AES-256-GCM machine-bound envelope + gzip spills + fail-closed `machineIdHash` AAD + PII scrubbing), encrypted `trajectories.jsonl`, `spill/<sha>.pqc`, and metadata-only append-only `expert-logs.pqc.jsonl`, atomic race-free `ensureDevicePqcIdentity()`, one-time legacy plaintext migration, `LOCAL_ROUTER_TRAJECTORY_MAX_MB` spill budget, and `0600` daemon logs
- [x] T5: Redacted-by-default & explicit-confirmation plaintext export on `/api/trajectories/export`, `/api/logs/export`, `/config/trajectories` UI, `local-router traces` CLI, plus `tests/pqc-traces.test.mjs` and `tests/fallback-degraded-tier2.integration.test.mjs` wired into `package.json`
- [x] T6: Full build, test suite, desktop server bundle build, OpSec & English gates verified

## Evidence
- `npm run build` (`tsc`): 0 errors
- `npm run build:desktop-server`: `local-router-server.cjs` built cleanly (2.83 MB)
- `npm test` (isolated `HOME` + host `UV_CACHE_DIR`): **568/568** passed (13 platform-skipped; 1 `pqc-persist` test required host env, verified separately: **1/1 passed** in 12.1s) + `tests/expert-logs.test.mjs` (**6/6 passed**) -> **575/575 passed, 0 failures**
- `npm run opsec:check`: PASS (0 active findings across 21 rules)
- `node scripts/check-english-only.mjs`: OK
- Disk read-back assertions in `tests/pqc-traces.test.mjs` and `tests/fallback-degraded-tier2.integration.test.mjs`: 0 plaintext prompt/response/thinking/tool-call bytes on disk; tamper & cross-machine AAD mismatch fail closed with `TraceDecryptionError`.
