---
plan_format: ainish/plan/v1
slug: fallback-serving-model-config
date: 2026-12-23
status: done
branch: feat/fallback-serving-model-config
worktree: ../local-router-worktrees/feat-fallback-serving-model-config
task_record: .agents/tasks/2026-12-23-21-fallback-serving-model-config.md
operator: antigravity
---

# Plan: Dynamically advertise the currently serving model config on fallback routes

## 1. Problem

Tools calling `local-router/fallback-models` (and other fallback routes) read `/v1/models`,
`/api/tags`, and `/api/show` to configure their context window, output budget, and context
management tooling (auto-compaction, truncation, prompt sizing). Today `fallbackModelPresentation`
advertises the chain-wide minimum (`Math.min`) across all enabled members, so any single 64K
or default-limit member in a 21-step chain collapses the route advertisement to `64000` context and
`4096` max output even when the model actually being served has a 1M context window (such as
`opencode-zen-hy4-flash-free`, `openrouter-glm-latest-free`, or `zai-glm-5.4`). In addition,
providers that publish no model limits (such as `opencode-zen`) leave discovered models like
`opencode-zen-hy4-flash-free` and `opencode-zen-deepseek-v4.1-flash-free` stuck at the `64000 / 4096`
default even though other providers in the router's own catalog publish their real 1M limits. The
router must dynamically advertise the currently serving model's real configuration and metadata across
every client surface and reconcile default-stuck model limits across providers.

## 2. Anchor Facts

- `fallbackModelPresentation` (`src/index.ts:4247-4287`) aggregates `contextLength` and `outputTokens`
  with `Math.min` over all active chain members (`16e8b60`), collapsing live `local-router/fallback-models`
  to `context_length: 64000`, `max_input_tokens: 64000`, `max_output_tokens: 4096` — established by reading
  `src/index.ts` and probing `GET http://127.0.0.1:11434/v1/models` and `POST /api/show`.
- `executeFallbackRoute` (`src/index.ts:9578-10074`) and `handleEmbeddingRequest` (`src/index.ts:9174-9388`)
  record stage outcomes in `healthRegistry`, but do not track which chain member most recently answered
  per fallback route — established from `src/index.ts`.
- `openAIModelEntry` (`src/index.ts:4086-4152`), `ollamaTag` (`src/index.ts:4375-4386`),
  `ollamaShowPayload` (`src/index.ts:4691-4729`), and `GET /api/fallback-models` (`src/routes/config-api.ts:1412`)
  all derive route metadata from `fallbackModelPresentation`; there is no single-model `GET /v1/models/*`
  endpoint and chat/messages responses do not emit `x-local-router-*` serving-model headers — established
  from `src/index.ts` and `src/routes/config-api.ts`.
- `reasoningEffortLevels` (`src/index.ts:4018-4035`) calls `reasoningLevelsFor(member.provider, member.model)`
  without checking `modelSupportsReasoning(member)`, causing `local-router/fallback-embedding` to advertise
  `reasoning_effort` levels from OpenRouter's provider policy — established from live `/v1/models` probe
  and `src/index.ts:4024-4030`.
- `opencode-zen-hy4-flash-free` (`ctx=64000, out=4096`) and `opencode-zen-deepseek-v4.1-flash-free`
  (`ctx=64000, out=4096`) remain at defaults in `endpoint-models-cache.json` because `opencode-zen`
  publishes no limits and `reconcileRegistryMetadata` (`src/index.ts:11607-11637`) only checks
  same-provider `PROVIDER_MODEL_REGISTRY[provider]`, while `openrouter::tencent/hy4-flash` (`1048576 / 65536`),
  `zenmux::tencent/hy4-flash` (`1048576 / 64000`), and `nous-portal::tencent/hy4-flash` (`1048576 / 471859`)
  are present in the same cache — established by inspecting `~/.config/local-router/endpoint-models-cache.json`
  and `src/provider-model-registries.ts`.
- `tests/fallback-route-floor-limits.test.mjs` pins the old floor behavior and must be updated to test
  dynamic serving-model advertisement and transitions — established from `tests/fallback-route-floor-limits.test.mjs`.

## 3. Plan

### Goals

- Every fallback route (`local-router/fallback-models` and any custom/purpose fallback route)
  dynamically resolves its currently serving chain member and advertises that member's real
  `context_length`, `max_input_tokens`, `max_output_tokens`, `upstream_name`, `pricing_per_1m`,
  `variant`, and structured `serving_model` metadata on `/v1/models`, `/v1/models/*`, `/api/tags`,
  `/api/show`, `/api/fallback-models`, and VS Code picker refreshes.
- Runtime failover, health quarantine, cooldown expiry, chain edits/reorders, enable/disable toggles,
  and provider key updates immediately move the advertised configuration to the active serving model.
- Successful routed chat/messages/responses/ollama completions emit `x-local-router-provider`,
  `x-local-router-model`, `x-local-router-served-model`, `x-local-router-context-length`, and
  `x-local-router-max-output-tokens` response headers.
- Default-stuck models (`64000 / 4096 / 0`) from limit-less providers (like `opencode-zen-hy4-flash-free`
  and `opencode-zen-deepseek-v4.1-flash-free`) reconcile deterministically from same-provider registries,
  same-provider non-default siblings, cross-provider registries, and cross-provider non-default live
  cache entries without ever overwriting genuine provider-published limits.
- Fallback Routes UI (`/config/fallback`) displays which model is currently serving and its live
  context/output budget.

### Non-goals

- No change to `filterEligibleFallbackModels` per-request multimodal/tools/context/reasoning-dial
  routing or escalating wraparound execution order.
- No copying of URLs (`endpoints`, `endpointUrls`, `batchEndpoint`), pricing, or upstream model IDs
  across providers during metadata reconciliation.
- No persistence of transient `lastServed` state into operator-authored `router-settings.json`
  (health quarantines already persist in `quarantine-state.json`).

### Constraints and invariants

- Threat model: `/v1/models`, `/v1/models/*`, `/api/tags`, and `/api/show` are reachable by keyed
  public clients via `inbound-auth.ts`. Advertised metadata and response headers must never expose
  secrets, keys, internal filesystem paths, or unvalidated upstream values; `GET /v1/models/*` must
  bound model ID length and reject control characters.
- Cross-provider reconciliation only replaces missing (`<= 0`) or default (`64000` / `4096`) limits
  with strictly positive finite integers; genuine provider-published limits are never overwritten.
- Route-level `capabilities.toolCalling`, `capabilities.imageInput`, `capabilities.caching`, and
  `capabilities.reasoning` remain truthful to what the active route can serve (so multimodal and
  tool requests continue routing to capable members even when step #1 is text-only), while
  `serving_model.capabilities` reports the exact individual capabilities of the currently serving
  model, and `reasoningEffortLevels` only consults members where `modelSupportsReasoning(member)` is true.
- `fallbackServingState` is bounded strictly to configured route IDs and pruned on route deletion.

### Proposed architecture

```
executeFallbackRoute / handleEmbeddingRequest (on 200)
        │
        ▼ recordFallbackServingModel(routeId, stepId, ...)
  fallbackServingState (Map<routeId, FallbackServingRecord>)
        │          ▲ invalidated on chain edit / clearProvider / clearAllParks / cooldown expiry
        ▼          │
resolveCurrentFallbackTarget(route)  ◄── activeFallbackModels + healthRegistry + fallbackStagePreflight
        │
        ▼ { stepId, spec, source, servedAt }
fallbackModelPresentation(route)
        ├──► GET /v1/models & GET /v1/models/*   (openAIModelEntry + serving_model)
        ├──► GET /api/tags                       (ollamaTag + serving_model)
        ├──► POST|GET /api/show                  (ollamaShowPayload + model_info + local_router_chain.serving)
        ├──► GET|POST /api/fallback-models       (servingModel + chainDetails[].serving/quarantined)
        ├──► configureVSCodeModelPicker & pi sync
        └──► /config/fallback UI badge

Boot & live refresh ──► reconcileCrossProviderMetadata (same-provider reg -> same-provider cache ->
                         cross-provider reg -> cross-provider cache) ──► fixes 64K/4K defaults
```

### Interfaces and data

- `src/model-metadata.ts`: new exported `reconcileCrossProviderMetadata(options)` helper (pure,
  deterministic, fills only missing/default `contextLength`/`outputTokens`).
- `src/provider-model-registries.ts` & `src/model-specs.json`: add factual `hy4-flash-free`, `hy4`,
  `deepseek-v4.1-flash-free`, `deepseek-v4.1-flash` under `opencode-zen`, plus `hy4` / `hy4-flash`
  canonical specs in `model-specs.json`.
- `src/index.ts`:
  - `FallbackServingRecord`, `ResolvedFallbackServingTarget`, `FallbackServingSummary`
  - `resolveCurrentFallbackTarget(route)`, `recordFallbackServingModel(...)`, `clearFallbackServingState(...)`
  - `fallbackModelPresentation(model)` uses current serving target's `contextLength`, `outputTokens`,
    `upstreamName`, `pricingPer1M`, `variant`, plus attaches `servingModel` metadata
  - `GET /v1/models/*` & `GET /models/*` single-model retrieval routes
  - `openAIModelEntry`, `ollamaTag`, `ollamaShowPayload` emit current serving model limits + `serving_model`
  - `sendSuccessfulProxyResponse` (and `/v1/messages` header forwarding) emits `x-local-router-provider`,
    `x-local-router-model`, `x-local-router-served-model`, `x-local-router-context-length`,
    `x-local-router-max-output-tokens`
  - `reconcileRegistryMetadata` and live provider refresh invoke `reconcileCrossProviderMetadata`
- `src/routes/config-api.ts`:
  - `GET /api/fallback-models` and `POST /api/fallback-models` include `servingModel`, `contextLength`,
    `outputTokens`, and per-member `serving` / `quarantined` flags in `chainDetails`
  - Invalidate route serving state on chain edits, reorders, toggles, deletions, key changes, and PQC resync
  - Pass live resolved model specs to `syncPiHarnessConfig`
- `src/agent-pi-config.ts`: accept optional `modelSpecs` (`contextWindow`, `maxTokens`, `reasoning`, `input`)
  in `syncPiHarnessConfig` (defaults preserved when omitted).
- `src/ui/pages/fallback.ts` & `src/ui/pages/layout.ts`: display active serving model badge & live limits.

### Files and symbols

- `src/model-metadata.ts` — `reconcileCrossProviderMetadata`, `PREFERRED_METADATA_PROVIDERS`.
- `src/provider-model-registries.ts` — `opencode-zen` entries for `hy4-flash-free`, `hy4`, `deepseek-v4.1-flash-free`, `deepseek-v4.1-flash`.
- `src/model-specs.json` — `hy4`, `hy4-flash` canonical specs.
- `src/index.ts` — `fallbackServingState`, `resolveCurrentFallbackTarget`, `fallbackModelPresentation`, `openAIModelEntry`, `ollamaTag`, `ollamaShowPayload`, `reasoningEffortLevels`, `GET /v1/models/*`, `sendSuccessfulProxyResponse`, `reconcileRegistryMetadata`, live discovery reconciliation.
- `src/routes/config-api.ts` — `fallbackChainDetails`, `/api/fallback-models`, cache invalidation hooks, `syncPiHarnessConfig` specs wiring.
- `src/agent-pi-config.ts` — optional `modelSpecs` parameter in `syncPiHarnessConfig` / `buildPiModelSpec`.
- `src/ui/pages/fallback.ts` & `src/ui/pages/layout.ts` — currently serving model badge and member chip indicator.
- `tests/fallback-route-floor-limits.test.mjs`, `tests/model-context-metadata.test.mjs`, `tests/model-context-boot.integration.test.mjs` — updated & expanded unit + integration tests.

### Alternatives considered

| Alternative | Why rejected |
|---|---|
| Keep `Math.min` floor across the whole chain | Any single 64K or default-limit member anywhere in a 21-step chain drags the route to 64K/4K, crippling context tooling on 1M models. |
| Revert to `Math.max` ceiling across the whole chain | Overstates limits whenever the 1M members are down/quarantined and a smaller model is actually serving. |
| Advertise only static step #1 without tracking runtime failover | Ignores quarantine and live failover: if steps #1-#7 are rate-limited and step #8 (HY4 free, 1M) is serving, static #1 lies about what is actually serving. |
| Hardcode HY4 limits only without generic cross-provider reconciliation | Every newly discovered free model on `opencode-zen` / limit-less providers would regress to 64K/4K again. |

### Risks and mitigations

| Risk | Mitigation |
|---|---|
| Cross-provider reconciliation overwrites an intentionally smaller provider-specific limit | Only fills fields that are missing (`<= 0`) or equal to `DEFAULT_CONTEXT_LENGTH` / `DEFAULT_OUTPUT_TOKENS`, and checks same-provider registry first. |
| `lastServed` becomes stale after a higher-priority member's cooldown expires or the operator reorders/re-keys | Track bypassed prefix + quarantine expiries at `servedAt` and invalidate on chain edits, key updates, and `clearProvider`/`clearAllParks`. |
| Route `capabilities.imageInput` drops to false when step #1 is text-only, breaking multimodal fallback | Keep route-level capabilities truthful to active chain members while exposing exact serving-model capabilities inside `serving_model`. |
| Existing `fallback-route-floor-limits.test.mjs` asserts old floor behavior | Replace its assertions with explicit tests for dynamic serving-model config, failover switching, cooldown recovery, and chain edits. |

## 4. Clarifications

### 4.1 Current serving model resolution order

- **Question:** How should Local Router determine which chain member is currently serving when answering `/v1/models`, `/api/tags`, `/api/show`, and `/api/fallback-models`?
- **Options:** 1. (Recommended) Use `lastServed` when still active, runnable, and no higher-priority member was newly added/reordered or recovered from cooldown since `servedAt`, otherwise the first runnable known member in chain order (skipping disabled, unkeyed, quarantined, unavailable/unknown, batch-only, and decision steps), falling back to forced last-pass recovery order when all are quarantined; 2. First active member in chain order only; 3. Last served member unconditionally until the next request.
- **Selected:** 1 — reflects both live failover (e.g. HY4 free answering after upstream 429s) and immediate updates on boot, chain edits, key updates, and cooldown expiration.
- **Trade-off accepted:** Requires invalidation hooks on chain mutation and key/park resets; keeps advertisement and execution planner aligned.
- **asked:** resolved from code
- **resolved by:** `src/index.ts` (`activeFallbackModels`, `fallbackStagePreflight`, `executeFallbackRoute`) and `src/health-registry.ts` (`mayAttempt`, `selectForcedLastPassMembers`)

### 4.2 Cross-provider metadata reconciliation for limit-less providers

- **Question:** How should models from providers that omit context/output limits (such as `opencode-zen-hy4-flash-free`) obtain accurate limits?
- **Options:** 1. (Recommended) Add verified entries to `PROVIDER_MODEL_REGISTRY`/`model-specs.json` AND add deterministic cross-provider reconciliation that fills only missing/default (`64000`/`4096`/`0`) limits from registries and non-default sibling cache rows; 2. Only add HY4 to the registry; 3. Always hardcode 1M on `opencode-zen`.
- **Selected:** 1 — fixes `hy4-flash-free` and `deepseek-v4.1-flash-free` immediately and prevents future limit-less provider models from getting stuck at 64K/4K, while never overwriting genuine provider limits.
- **Trade-off accepted:** Depends on `normalizeModelAlias` matching model families cleanly; mitigated by running same-provider registry first and validating positive finite integers only.
- **asked:** resolved from code
- **resolved by:** `src/model-metadata.ts` (`normalizeModelAlias`, `reconcileModelMetadata`), `src/index.ts:11607`, and live `~/.config/local-router/endpoint-models-cache.json`

## 5. Todos

- [x] **T1** Add `reconcileCrossProviderMetadata` in `src/model-metadata.ts`, add `opencode-zen` `hy4` / `deepseek-v4.1-flash` registry rows and `model-specs.json` entries, and wire cross-provider reconciliation into boot and live refresh in `src/index.ts`.
  - from: §3 | done when: `opencode-zen-hy4-flash-free` and other default-stuck models reconcile to real limits without overwriting genuine provider limits | verify: `npm run build && node --test tests/model-context-metadata.test.mjs tests/model-context-boot.integration.test.mjs && npm run validate:model-specs`
- [x] **T2** Implement live per-route serving model state (`fallbackServingState`, `resolveCurrentFallbackTarget`, `recordFallbackServingModel`, `clearFallbackServingState`) and update `fallbackModelPresentation` and `reasoningEffortLevels` in `src/index.ts`.
  - from: §3 | done when: fallback routes dynamically advertise the currently serving model's context, output, pricing, upstream name, and `serving_model` details | verify: `npm run build && node --test tests/fallback-route-floor-limits.test.mjs`
- [x] **T3** Expose dynamic serving model metadata across `GET /v1/models`, `GET /v1/models/*`, `GET /api/tags`, `/api/show`, `/api/fallback-models`, `sendSuccessfulProxyResponse` response headers, `syncPiHarnessConfig`, and `/config/fallback` UI.
  - from: §3 | done when: all client wires, headers, harness sync, and UI reflect live serving model config and invalidate on edits/key updates | verify: `npm run build && node --test tests/fallback-route-floor-limits.test.mjs tests/agent-hermes-pi-config.test.mjs tests/ui-page-scripts-parse.test.mjs`
- [x] **T4** Update and expand unit + integration tests covering dynamic serving-model advertisement, live failover transition, cooldown recovery, chain edits, single-model `/v1/models/*`, response headers, and cross-provider metadata reconciliation; run full verification gates.
  - from: §3 | done when: full `npm test`, `npm run validate:model-specs`, `npm run verify:plans`, and `npm run opsec:check` pass | verify: `npm test && npm run validate:model-specs && npm run verify:plans && npm run opsec:check`
- [x] **T5** Update coordination records (plan `status: done`, task record, COMMS ledger, memory file, `llms.txt`), commit with operator sole authorship, push branch, and open PR to `main`.
  - from: contract | done when: PR is open off `feat/fallback-serving-model-config` with clean scoped diff and green checks | verify: `git status && gh pr view`

## 6. Verification

- `npm run build` — compiles cleanly with 0 TypeScript errors.
- `node --test tests/fallback-route-floor-limits.test.mjs tests/model-context-metadata.test.mjs tests/model-context-boot.integration.test.mjs tests/agent-hermes-pi-config.test.mjs tests/ui-page-scripts-parse.test.mjs` — all pass.
- `npm test` — full integration test suite passes.
- `npm run validate:model-specs` — passes with 0 errors.
- `npm run verify:plans` — passes with 0 errors.
- `npm run opsec:check` — passes clean.

## 7. Open Decisions

- _(empty)_
