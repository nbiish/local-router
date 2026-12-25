---
plan_format: ainish/plan/v1
slug: fallback-telemetry-pqc-traces
date: 2026-12-24
status: done
branch: feat/fallback-telemetry-pqc-traces
worktree: ../local-router-worktrees/feat-fallback-telemetry-pqc-traces
task_record: .agents/tasks/2026-12-24-23-fallback-telemetry-pqc-traces.md
operator: nbiish
---

# Plan: Implement 2026-12-24 Live Trace Audit Suggestions (Fallback Tier-2 & Provider Quirks, Telemetry v4 & Compaction, PQC-Encrypted Traces & Logs)

## 1. Problem

Live trace auditing on `2026-12-24T19:44Z` uncovered three concrete clusters of routing, observability, and security-at-rest defects recorded in `.agents/suggestions/2026-12-24-19-*.md`:

1. **Fallback routing & provider quirks:** Tier-2 `degradedTargets` are unreachable whenever `eligibleTargets` is empty because `executeFallbackRoute` returns HTTP 502 before building `tier2Plan`; `zai-glm-5.4` advertises `["none","medium"]` and sends disabled thinking upstream (causing HTTP 400 code `1210`); permanent invalid-model 400/404 responses retry 3x inside a single request; `opencode-zen` `FreeUsageLimitError` 429s park as short transient rate limits instead of quota exhaustion; and `cursor-deepseek-v41-flash-1017` falls back to 64K/4K limits due to missing `v41`↔`v4.1` alias matching and Cursor catalog entries.
2. **Trajectory compaction & telemetry gaps:** `compactLog()` deletes `99.2%` of retained `stages[i].outbound` spill files because it only collects hashes from `record.receipts`; records lack `ttftMs`, `tokensPerSecond`, `finishReason`, advertised `servingModel` + `fallbackRevision` + PQC readiness snapshots; `resolveTrajectoryClient()` collapses SDK/tool headers into generic `openai`; and `/api/chain/recommendations` waits 24 hours before flagging steps with 100% permanent invalid-model errors.
3. **Plaintext local traces & logs at rest:** Trajectories, 190 MB+ of spill files, and `expert-logs.json` (8.9 MB synchronously rewritten on every request) sit in plaintext on disk with upstream `user_id` PII inside error previews, while daemon logs (`proxy-*.log`, `launchd.log`, `launchd.err`) are created mode `0644`.

## 2. Anchor Facts

- `src/index.ts:10076-10113` returns HTTP 502 on `if (eligible.length === 0)` before building `tier2Plan` from `filterResult.degraded` — verified in `origin/main` (`47a2bed`).
- `src/index.ts:7864` already exports `isRetryableAgainstSameMember(errorType)`, which returns `false` for `upstream_model_not_found`, `upstream_route_not_found`, and `upstream_http_invalid_request`, but `executeFallbackRoute` (`src/index.ts:10250-10305`) never calls it inside the per-stage retry loop — verified in `origin/main`.
- `src/index.ts:7768-7825` only checks `MODEL_NOT_FOUND_RE` on HTTP 404 (not HTTP 400 like OpenRouter `"is not a valid model ID"`), does not match `"Requested model is not valid"`, and checks `status === 429` before `USAGE_LIMIT_RE` — verified in `origin/main`.
- `src/provider-policy.ts:436,605,751` maps Z.AI GLM models to `enable-thinking` (`["none","medium"]`) and `clampThinkingLevel` always returns `'none'` on `'none'`, whereas `src/model-specs.json:86-93` and live Z.AI code `1210` establish `glm-5.4` always thinks and accepts `low | high | max` — verified in `origin/main`.
- `src/model-metadata.ts:154-169` strips `-1017` from `deepseek-v41-flash-1017` to `deepseek-v41-flash`, which fails to match `deepseek-v4.1-flash` because `v41` vs `v4.1` is not normalized; `PROVIDER_MODEL_REGISTRY.cursor` lists only 5 models and omits `deepseek-v41-flash` — verified in `origin/main`.
- `src/trajectories.ts:341-370` (`compactLog`) only adds `Object.values(record.receipts || {})` to `referenced`, deleting `stage.outbound.sha` spill files — verified in `origin/main`.
- `src/pqc-entitlement.ts:264,637` and `src/fallback-cloud-sync.ts:48-154` already ship `@noble/post-quantum/ml-kem.js` (`ml_kem768`), `ensureDevicePqcIdentity()` (`device-pqc-identity.json`), and `getHardwareMachineIdHash()` — verified in `origin/main`.
- `src/expert-logs.ts:102-136` hardcodes `~/.config/local-router/expert-logs.json` and synchronously rewrites the full pretty-printed JSON including duplicated `content`/`thinking`/`toolCalls` on every request — verified in `origin/main`.
- `bin/local-router.js:416,676` calls `fs.openSync(logPath, 'a')` without mode `0o600`, and `src/log-rotation.ts` does not tighten log permissions to `0o600` — verified in `origin/main`.
- Open PR #81 (`fix/preserve-fallback-order-on-boot`) is independent and touches boot ordering / `src/pqc-bin-path.ts`; this work branches cleanly from `origin/main` (`47a2bed`) as a standalone PR.

## 3. Plan

### Threat Model

- **Assets protected:** Local user prompts, model responses, reasoning traces, tool-call arguments, outbound provider payloads, and upstream account IDs (`user_id`, bearer/session tokens) persisted in `~/.config/local-router/trajectories/`, expert logs, and daemon logs; plus fallback-chain availability and operator-authored routing truth (`router-settings.json`).
- **Adversaries & failure modes:** Local non-privileged accounts, stray backups, disk scrapers, or shared bug reports reading plaintext traces or `0644` daemon logs; ciphertext/AAD tampering or cross-machine blob copying without explicit export; unbounded disk growth from multi-turn spill loops; and silent routing/observability loss.
- **Controls:** FIPS 203 ML-KEM-768 + SP 800-38D AES-256-GCM machine-bound encryption (`machineIdHash` + store kind + record/sha AAD) failing closed on tamper or cross-machine copy; PII scrubbing prior to storage; redacted-by-default exports with explicit confirmation for plaintext export; deterministic spill byte budget with gzip compression; `0600` POSIX permissions on daemon logs; advisory-only recommendations.

### Goals

- Tier-2 `degradedTargets` execute cleanly whenever `eligibleTargets` is empty, recording `reasoningDialDowngraded: true` and `requestedLevel`.
- `zai-glm-5.4` advertises `["low","high","max"]` and never sends thinking-disabled / `none` upstream; conflicting opt-out fields are coerced to `low` with shaping recorded.
- Permanent invalid-model 400/404 responses fail fast on attempt 1 without intra-request retries, park immediately in `healthRegistry`, and surface immediate `permanent_model_error` recommendations in `/api/chain/recommendations`.
- `FreeUsageLimitError` / free usage limit 429s classify as `upstream_http_quota` with longer quota cooldown (default 30 min) instead of 5 min burst rate-limit retries.
- `cursor-deepseek-v41-flash-1017` and similar undotted-version or `-ultra-fast` aliases reconcile cleanly to their real 1M/384K context/output limits; retired `z-ai/glm-5.3-free` removed from ZenMux default registry/seed.
- `compactLog()` retains every `stage.outbound.sha` spill referenced by retained records and enforces `LOCAL_ROUTER_TRAJECTORY_MAX_MB` (default 100 MB).
- `TrajectoryRecord` schema v4 adds optional `ttftMs`, `tokensPerSecond`, `finishReason`, `chain.fallbackRevision`, `chain.advertisedServingModel`, `chain.pqcBundleLoaded`, `chain.pqcError`, and richer `resolveTrajectoryClient()`.
- Local trajectories, gzip-compressed spill blobs (`spill/<sha>.pqc`), and metadata-only append-only `expert-logs.pqc.jsonl` contain zero plaintext prompt/response/tool-call strings on disk, with transparent authenticated decryption inside the local server, one-time legacy plaintext migration, redacted-by-default exports + explicit plaintext opt-in, and `0600` daemon logs.

### Non-goals

- Never auto-mutate `router-settings.json` or `disabledModels` from `/api/chain/recommendations` (operator-authored chain remains sole truth).
- Do not change PQC cloud sync (`fallback-models-v1`) or overlap PR #81's boot-order / `pqc-bin-path` changes.
- Do not add new third-party npm dependencies (`@noble/post-quantum` and Node built-in `crypto`/`zlib` already satisfy all crypto/compression needs).

### Proposed Architecture

- **`src/trace-crypto.ts` (new module):** Machine-bound PQC at-rest encryption layer using `ensureDevicePqcIdentity()` (FIPS 203 `ML-KEM-768`) + `getHardwareMachineIdHash()` + Node `crypto` `AES-256-GCM` + `zlib` gzip.
  - Per-store rotating daily 256-bit DEK stored wrapped in `<storeDir>/trace-dek.pqc.json` (`0600`), wrapped with `ML-KEM-768` shared secret + `SHA3-256` KDF + `AES-256-GCM` with AAD `lr-trace-dek-v1|<machineIdHash>|<devicePubHash>|<keyId>`.
  - Unwrapped DEKs cached in process memory keyed by `(storeDir, keyId, machineIdHash, devicePubHash)` so 2,000-line reads take milliseconds without sacrificing ML-KEM-768 root wrapping.
  - Record envelopes: `local-router-trace-envelope/v1` JSON lines (`{ schema, alg, kind, keyId, id, nonceB64, ctB64 }`, AAD `lr-trace-v1|<machineIdHash>|<kind>|<id>`).
  - Spill envelopes: `spill/<sha256>.pqc` (`encoding: "gzip"`, AAD `lr-trace-v1|<machineIdHash>|spill|<sha256>`).
  - Fail-closed decryption: tampered ciphertext/nonce/AAD or mismatched machine identity throws explicit `TraceDecryptionError`.
  - Redaction & scrubbing helpers: `scrubSensitiveText()` (strips `user_id`, bearer/JWT/API key/cookie fragments, emails), `redactTrajectoryRecord()`, `redactExpertLog()`.
- **`src/trajectories.ts`:**
  - Bump `TRAJECTORY_SCHEMA_VERSION = 4` (all new fields optional, v1–v3 compatible).
  - Encrypt every appended record and gzip+encrypt every spill blob via `src/trace-crypto.ts`; transparently decrypt in `loadTrajectories()`, `getTrajectory()`, `readReceiptPayload()`.
  - One-time migration (`migrateLegacyTracesIfNeeded`) encrypts plaintext JSONL lines & `spill/<sha>.txt` in place (or purges if `LOCAL_ROUTER_TRACE_LEGACY_ACTION=purge`), verifying read-back before unlinking legacy `.txt` files.
  - Fix `compactLog()` to collect `stage.outbound.sha` alongside `record.receipts` and enforce `LOCAL_ROUTER_TRAJECTORY_MAX_MB` (default `100` MB) spill budget by pruning oldest records/spills while preserving newest records' spills.
  - Add `exportTrajectories({ mode: 'redacted' | 'full' })`, richer `resolveTrajectoryClient(headerValue, userAgent, extraHeaders?)`, `normalizeFinishReason()`, and `permanent_model_error` detection helper.
- **`src/expert-logs.ts`:**
  - Respect `LOCAL_ROUTER_CONFIG_DIR` via `machineConfigPath()` dynamically.
  - Persist append-only metadata-only encrypted records in `expert-logs.pqc.jsonl` (stripping duplicate `content`/`thinking`/`toolCalls` from disk while keeping bounded in-memory session logs for active callers and passing full bodies to `onComplete` -> `TrajectoryTracker`).
  - One-time migration from legacy plaintext `expert-logs.json` -> `expert-logs.pqc.jsonl` + unlink plaintext file.
  - Capture `firstTokenMs` (`ttftMs`) and `finishReason` on `LogEntryTracker` / `createUsageSpyStream` for both streaming and non-streaming responses.
- **`src/provider-policy.ts` & `src/reasoning.ts`:**
  - Add `'max'` to `ThinkingLevel` / `THINKING_LEVEL_ORDER`, add `alwaysOn?: boolean` to `ReasoningPolicy`.
  - Add `glm-5.4` family override (`dialect: 'openai-effort'`, `levels: ['low', 'high', 'max']`, `defaultLevel: 'high'`, `alwaysOn: true`) ahead of the general `glm` override.
  - Update `clampThinkingLevel()` and `applyReasoningPolicy()` so always-on models coerce opt-out/`none` to `low`, strip conflicting disable flags (`enable_thinking: false`, `thinking: { type: 'disabled' }`), and surface coercion metadata for trajectory stages.
- **`src/index.ts`, `src/health-registry.ts`, `src/usage-policy.ts`, `src/model-metadata.ts`, `src/provider-model-registries.ts`, `src/routing-defaults.ts`:**
  - Fix `executeFallbackRoute` guard (`eligible.length === 0 && degraded.length === 0`), `tier1Plan` guard, and call `isRetryableAgainstSameMember(result.error.errorType)` to fail fast on attempt 1 for permanent invalid-model/invalid-request/auth/payment/quota failures.
  - Expand `classifyHttpFailure` (`MODEL_NOT_FOUND_RE` on 400/404/422; `FreeUsageLimitError` / usage-limit 429 -> `upstream_http_quota`), add longer default quota cooldown (`LOCAL_ROUTER_HEALTH_COOLDOWN_QUOTA_MIN`, default `30` min) in `usage-policy.ts`/`health-registry.ts`, and track permanent failure streaks for fast `/api/chain/recommendations`.
  - Add `v4.1`↔`v41` and `-(?:ultra-)?fast` alias normalization in `src/model-metadata.ts`, add `deepseek-v41-flash` / `deepseek-v41-flash-1017` to `PROVIDER_MODEL_REGISTRY.cursor`, add alias-based metadata lookup fallback in `src/index.ts`, and retire broken `z-ai/glm-5.3-free` from `PROVIDER_MODEL_REGISTRY.zenmux` & `DEFAULT_FALLBACK_FREE_IDS`.
  - Wire v4 trajectory fields (`ttftMs`, `tokensPerSecond`, `finishReason`, `chain.fallbackRevision`, `chain.advertisedServingModel`, `chain.pqcBundleLoaded`, `chain.pqcError`, expanded `resolveTrajectoryClient`, scrubbed `providerErrorPreview`).
- **`src/routes/config-api.ts`, `src/ui/pages/trajectories.ts`, `src/ui/pages/layout.ts`, `src/log-rotation.ts`, `bin/local-router.js`, `bin/localrouter.js`:**
  - Add fast `permanent_model_error` recommendations in `GET /api/chain/recommendations` (3+ consecutive permanent errors, 0 successes).
  - Default `GET /api/trajectories/export` and `GET /api/logs/export` to redacted mode (`mode=redacted`); require `?mode=full&confirm=plaintext` for plaintext export (HTTP 400 otherwise).
  - Add Redacted vs explicit-confirm Full Plaintext export buttons and v4 telemetry metrics (`TTFT`, `tok/s`, `finishReason`, `servingModel`, `PQC`) in `/config/trajectories` UI, plus `local-router traces` CLI subcommand.
  - Enforce `0o600` mode when creating/rotating `proxy-*.log`, `launchd.log`, `launchd.err`, and `ollama-backend-*.log`.

### Risks and Mitigations

| Risk | Mitigation |
|---|---|
| Always-on `glm-5.4` policy could break existing `provider-policy-matrix` opt-out test | Explicitly assert always-on coercion (`!levels.includes('none') -> levels[0]`) while keeping strict `none` assertion for every non-always-on pairing. |
| PQC encryption breaks existing `trajectories.test.mjs` or `expert-logs.test.mjs` | Keep `loadTrajectories`, `getTrajectory`, `readReceiptPayload`, `getExpertLogs`, `analyzeLogs` transparent in memory; derive per-store DEK under `trajectoryDir()` / `machineConfigPath()` so temp test dirs stay isolated. |
| Legacy trace migration loses data if interrupted | Write encrypted temp file + atomic rename; verify `.pqc` spill read-back before unlinking legacy `.txt`; keep `expert-logs.json` until `expert-logs.pqc.jsonl` verifies. |
| Large spill compaction deletes active spills | Collect both `record.receipts` and `stage.outbound` hashes before pruning; enforce `LOCAL_ROUTER_TRAJECTORY_MAX_MB` by retiring oldest records first. |

## 4. Clarifications

### 4.1 Scope of "most recent suggestions"

- **Selected:** Implement all three open `2026-12-24-19-*` suggestions (`fallback-degraded-tier2-and-provider-quirks`, `trajectory-compaction-and-telemetry-gaps`, `pqc-encrypt-local-traces-and-logs`). The earlier `2026-12-21-23-opsec-license-canonical-exemption` was already resolved by merged PR #74 (`2d24f26`).
- **asked:** resolved from code
- **resolved by:** `.agents/suggestions/` listing and `git log origin/main --grep=licens`.

### 4.2 Expert-logs storage strategy

- **Selected:** Store `expert-logs` metadata-only (omitting duplicated `content`, `thinking`, `toolCalls`) in append-only PQC-encrypted `expert-logs.pqc.jsonl`, migrating and removing legacy plaintext `expert-logs.json` while preserving in-memory `ExpertLog` compatibility for `/api/logs`, `/api/logs/analyze`, and existing tests.
- **asked:** resolved from code
- **resolved by:** `src/expert-logs.ts`, `tests/expert-logs.test.mjs`, and `.agents/suggestions/2026-12-24-19-pqc-encrypt-local-traces-and-logs.md` §3.

## 5. Todos

- [x] **T1** Fix tier-2 `degradedTargets` early-502 bug, fail-fast non-retryable intra-request loop, `FreeUsageLimitError` quota classification/cooldown, and `MODEL_NOT_FOUND_RE` 400/404 handling in `src/index.ts`, `src/health-registry.ts`, `src/usage-policy.ts`.
  - from: §3 | done when: tier-2 executes when `eligible` is empty, invalid-model fails fast on attempt 1, free usage limit parks as quota | verify: `node --test tests/fallback-topology.test.mjs tests/health-registry.test.mjs tests/usage-policy.test.mjs`
- [x] **T2** Update `zai-glm-5.4` always-on thinking policy (`["low","high","max"]`) in `src/provider-policy.ts` / `src/reasoning.ts` and fix `cursor-deepseek-v41-flash-1017` alias reconciliation + catalog cleanup in `src/model-metadata.ts`, `src/provider-model-registries.ts`, `src/routing-defaults.ts`, `src/index.ts`.
  - from: §3 | done when: `zai/glm-5.4` advertises `["low","high","max"]` and coerces `none`->`low`, `cursor-deepseek-v41-flash-1017` resolves 1M/384K | verify: `node --test tests/provider-policy-matrix.test.mjs tests/model-context-metadata.test.mjs`
- [x] **T3** Fix `compactLog()` retaining `stage.outbound` spills, add v4 telemetry (`ttftMs`, `tokensPerSecond`, `finishReason`, `chain.fallbackRevision`, `chain.advertisedServingModel`, `chain.pqcBundleLoaded`, `chain.pqcError`), enrich `resolveTrajectoryClient()`, and add fast `permanent_model_error` recommendations in `/api/chain/recommendations`.
  - from: §3 | done when: `stage.outbound` survives compaction, v4 fields recorded on live calls, `/api/chain/recommendations` flags 3+ permanent invalid-model failures immediately | verify: `node --test tests/trajectories.test.mjs tests/auto-disable.test.mjs`
- [x] **T4** Implement `src/trace-crypto.ts` (ML-KEM-768 + AES-256-GCM machine-bound envelope + gzip spills + fail-closed AAD + PII scrubbing + redaction), wire encrypted storage & legacy migration into `src/trajectories.ts` and `src/expert-logs.ts`, enforce `LOCAL_ROUTER_TRAJECTORY_MAX_MB`, and tighten daemon log permissions to `0600` in `src/log-rotation.ts` & `bin/local-router.js`.
  - from: §3 | done when: zero plaintext prompt/response/tool-call bytes on disk, tamper/cross-machine fails closed, legacy files migrate losslessly, daemon logs `0600` | verify: `node --test tests/pqc-traces.test.mjs tests/trajectories.test.mjs tests/expert-logs.test.mjs`
- [x] **T5** Update `/api/trajectories/export`, `/api/logs/export`, `/config/trajectories` UI, `bin/local-router.js` (`traces` CLI), and add end-to-end integration tests for tier-2 degraded fallback, compaction read-back, PQC encryption/tamper/migration, and redacted vs full export.
  - from: §3 | done when: exports default redacted + require explicit confirmation for plaintext, UI script parses cleanly, all new integration tests pass | verify: `node --test tests/ui-page-scripts-parse.test.mjs tests/pqc-traces.test.mjs tests/fallback-degraded-tier2.integration.test.mjs`
- [x] **T6** Run full build, test suite, `docs:providers` sync if needed, `npm run opsec:check`, `node scripts/check-english-only.mjs`, and live smoke verification, then commit, push PR, and update coordination records.
  - from: §3 | done when: all checks green and PR opened | verify: `npm run build && npm test && npm run opsec:check && node scripts/check-english-only.mjs`

## 6. Verification

- `npm run build` — 0 TypeScript errors.
- `node --test tests/fallback-degraded-tier2.integration.test.mjs tests/pqc-traces.test.mjs tests/trajectories.test.mjs tests/expert-logs.test.mjs tests/provider-policy-matrix.test.mjs tests/model-context-metadata.test.mjs tests/health-registry.test.mjs tests/usage-policy.test.mjs tests/ui-page-scripts-parse.test.mjs` — 100% pass.
- `npm test` — full test suite green (0 failures).
- `npm run opsec:check` — PASS (0 active findings).
- `node scripts/check-english-only.mjs` — OK.
- Disk read-back grep check against generated trajectory/spill/expert-log files — 0 plaintext prompt/response/tool-call matches.

## 7. Open Decisions

- None.
