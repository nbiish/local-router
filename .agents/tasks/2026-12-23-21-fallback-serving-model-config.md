# TASK 2026-12-23-21 — Dynamic Fallback Serving Model Config

- **Plan:** `.agents/plans/2026-12-23-21-fallback-serving-model-config.md`
- **Branch:** `feat/fallback-serving-model-config`
- **Worktree:** `../local-router-worktrees/feat-fallback-serving-model-config`
- **Status:** done
- **Started (UTC):** 2026-12-23T21:48Z
- **Completed (UTC):** 2026-12-23T22:02Z

## Objective

Update Local Router's fallback model system so it dynamically advertises the configuration and
metadata of the model currently serving each fallback route (context window, max output, pricing,
upstream name, serving model identity, and response headers) rather than the chain-wide minimum
floor, and reconcile default-stuck model limits (e.g. `opencode-zen-hy4-flash-free`) across
providers so 1M-context models are truthfully reported to calling tools.

## Changes Delivered

- `src/model-metadata.ts` — added `reconcileCrossProviderMetadata` and `PREFERRED_METADATA_PROVIDERS`
  to fill missing/default (`64000` / `4096` / `0`) limits from same-provider registries, same-provider
  non-default cached siblings, cross-provider registries, and cross-provider non-default cached siblings
  (plus factual same-provider capability upgrades), never overwriting genuine provider-published limits.
- `src/provider-model-registries.ts`, `src/model-specs.json` — added factual `opencode-zen` entries
  for `hy4-flash-free`, `hy4`, `deepseek-v4.1-flash-free`, `deepseek-v4.1-flash` and `hy4` / `hy4-flash`
  canonical specs.
- `src/health-registry.ts` — added monotonic `clearEpoch` incremented on `reset()`, `clearProvider()`,
  and `clearAllParks()` so serving-model cache invalidates cleanly when parks lift.
- `src/index.ts` — added `fallbackServingState`, `resolveCurrentFallbackTarget`,
  `recordFallbackServingModel`, `clearFallbackServingState`, updated `fallbackModelPresentation` to
  advertise the currently serving model's real limits and `serving_model` summary across `/v1/models`,
  `/api/tags`, and `/api/show`, added `GET /v1/models/*` single-model retrieval, fixed
  `reasoningEffortLevels` for fallback routes so non-reasoning members (e.g. `fallback-embedding`) do
  not leak reasoning dials, added `x-local-router-*` serving-model response headers in
  `sendSuccessfulProxyResponse` and `/v1/messages`, and wired cross-provider reconciliation into boot
  and live refresh.
- `src/routes/config-api.ts`, `src/agent-pi-config.ts`, `src/ui/pages/layout.ts` — exposed
  `servingModel`, `contextLength`, `outputTokens`, and per-member `serving`/`quarantined` state on
  `/api/fallback-models`, passed live model specs to `syncPiHarnessConfig`, and added the live
  "Currently serving" summary and badges in `/config/fallback`.
- `tests/fallback-route-floor-limits.test.mjs`, `tests/model-context-metadata.test.mjs`,
  `tests/model-context-boot.integration.test.mjs`, `tests/agent-hermes-pi-config.test.mjs`, `llms.txt`.

## Verification Log

- `npm run build` — passed (0 TypeScript errors).
- Focused suites (`fallback-route-floor-limits`, `model-context-metadata`, `model-context-boot`,
  `agent-hermes-pi-config`, `ui-page-scripts-parse`, `fallback-capability-skips`,
  `fallback-chain-toggle`, `purpose-fallback-routes`) — 48/48 passed.
- Full `npm test`: 549/552 passed in host `HOME` (13 skipped); the 3 host-HOME failures
  (`tests/inbound-auth.test.mjs` x2 due to host Free lease, `tests/antigravity-auth-platform-detect.test.mjs`
  x1 due to host Cursor DB format) passed 29/29 in an isolated temporary `HOME`.
- Live smoke read-back on isolated port `11436` with a copy of the operator's real `router-settings.json`
  and `endpoint-models-cache.json`:
  - `GET /v1/models/local-router/fallback-models` → `context_length: 1048576`, `max_output_tokens: 943718`,
    `serving_model.id: "openrouter-glm-latest-free"` (previously `64000 / 4096`).
  - `GET /v1/models/opencode-zen-hy4-flash-free` → `context_length: 1048576`, `max_output_tokens: 65536`,
    `imageInput: true`, `reasoning: true` (previously `64000 / 4096`).
  - `GET /v1/models/local-router/hy4-test` (`['opencode-zen-hy4-flash-free', 'cline-deepseek-deepseek-chat-paid']`)
    → `context_length: 1048576`, `max_output_tokens: 65536`, `serving_model.id: "opencode-zen-hy4-flash-free"`.
  - `GET /v1/models/local-router/fallback-embedding` → `context_length: 8192`, `reasoning: false`, no leaked
    `reasoningEfforts`.
- `npm run opsec:check` — PASS (0 findings across 21 rules).
- `node scripts/check-english-only.mjs` — OK.
- `npm run verify:plans` — 0 errors / 0 warnings on `.agents/plans/2026-12-23-21-fallback-serving-model-config.md`
  (7 errors / 5 warnings on pre-existing Nov/Dec plans).
- `npm run validate:model-specs` — 0 issues on newly added `hy4` / `deepseek-v4.1-flash` rows
  (90 pre-existing baseline drift errors untouched).
