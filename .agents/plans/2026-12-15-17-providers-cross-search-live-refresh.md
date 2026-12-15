---
plan_format: ainish/plan/v1
slug: providers-cross-search-live-refresh
date: 2026-12-15
status: done
branch: feat/providers-cross-search
worktree: /Volumes/1tb-sandisk/code-external/local-router-worktrees/lr-providers-search
task_record: .agents/tasks/2026-12-15-17-providers-cross-search.md
operator: explicit-request
---

# Plan: Cross-Provider Model Search with Connected-Provider Live Refresh (`local-router`)

## 1. Problem

On the Models and Providers page (`/config/providers`), model search was previously tucked inside `#curationControls` without a Search submit action and only filtered already-cached DOM rows. Operators need a prominent search across all providers where clicking **Search** refreshes all live models for all connected providers first so results are accurate and up to date without wiping curated selections.

## 2. Anchor Facts

- `/config/providers` is rendered by `src/ui/pages/providers.ts` and driven by client-side JS in `src/ui/pages/layout.ts` — established from reading `src/ui/pages/providers.ts` and `src/ui/pages/layout.ts`.
- `POST /api/refresh-endpoint-models` in `src/routes/config-api.ts` previously queried all providers (`allProviderSummaries()`) without `connectedOnly` filtering or per-provider `withTimeout` guards, while preserving curation (`preservedSelection: true`, `deselectedCount: 0`) — established from reading `src/routes/config-api.ts` and `src/index.ts`.
- `fetchProviderEndpointModels` in `src/index.ts` called `providerRegistryModels(providerName)` which unioned `rawProviderCacheModels` (the stale prior cache), preventing retired live models from dropping out on live refresh — established from `src/index.ts` and caught by `tests/providers-cross-search.integration.test.mjs`.
- `src/providers/groq.ts` only checked `process.env.GROQ_API_KEY`, ignoring UI/PQC-saved `LOCALROUTER_GROQ_API_KEY` — established from reading `src/providers/groq.ts` and `src/index.ts`.

## 3. Plan

### Goals

- Provide an always-visible cross-provider search bar (`#catalogSearchForm`, `#catalogSearch`, `#catalogSearchBtn`, `#catalogSearchClearBtn`, `#catalogSearchStatus`) on `/config/providers`.
- Refresh live models across all connected providers upon clicking **Search** (or pressing Enter) before applying multi-token filtering across all providers.
- Preserve existing curated selections and protect cached sections during transient upstream outages.

### Non-goals

- Changing fallback chain execution or curation merge-guard thresholds.
- Querying disconnected/unkeyed providers during Search refresh.

### Constraints and invariants

- **Threat model:** Protect provider API keys & OAuth tokens, operator curation selection (`model-source-config.json`), fallback chains (`router-settings.json`), and loopback-only UI against XSS, accidental curation wipes, secret leakage in diagnostics, or UI stalls from slow upstreams.
- All user-visible status strings rendered with `innerText` (no unescaped HTML).
- Every provider fetch in bulk refresh bounded by `PROVIDER_ENDPOINT_REFRESH_TIMEOUT_MS`.

### Proposed architecture

```text
/config/providers (#catalogSearchForm submit)
  -> POST /api/refresh-endpoint-models { connectedOnly: true }
       -> queryProviderEndpoints({ connectedOnly: true }) [providerHasConfiguredKey + withTimeout]
       -> mergeProviderEndpointModels (preserve cache on transient upstream failure, prune retired live models)
  -> loadCatalog() + applyCatalogFilters() [multi-token match across provider/display/id/model + archived]
```

### Interfaces and data

- `POST /api/refresh-endpoint-models` accepts optional `{ connectedOnly?: boolean }` (400 if non-boolean; default `false`) and returns `{ success, count, deselectedCount, preservedSelection, connectedOnly, refreshedProviders, liveProviders, failedProviders, providerResults, data }`.
- `providerRegistryModels(providerName, { includeCache?: boolean })` passes `includeCache: source !== 'live'` from `fetchProviderEndpointModels`.

### Files and symbols

- `src/index.ts` — `queryProviderEndpoints`, `providerRegistryModels`, `fetchProviderEndpointModels`.
- `src/routes/config-api.ts` — `POST /api/refresh-endpoint-models` `connectedOnly` handling and telemetry payload.
- `src/providers/groq.ts` — `getGroqApiKey` (`LOCALROUTER_GROQ_API_KEY || GROQ_API_KEY`) and `getGroqBaseUrl`.
- `src/ui/pages/providers.ts` & `src/ui/pages/layout.ts` — `#catalogSearchForm`, `searchAllProviderModels`, `applyCatalogFilters`, `parseSearchTokens`, `matchesSearchTokens`, `rowSearchText`, `clearCatalogSearch`, `refreshEndpointModels`.
- `tests/providers-cross-search.integration.test.mjs` & `package.json` — integration + client-flow tests and `package-lock.json` `ws@8.23.2` security fix.

### Alternatives considered

| Alternative | Why rejected |
|---|---|
| Refresh all providers (including disconnected ones) on Search | Wastes network calls/timeouts on unconfigured providers and slows Search. |
| Client-only search without backend `connectedOnly` flag | Cannot avoid querying disconnected providers or return per-provider live/fallback telemetry. |

### Risks and mitigations

| Risk | Mitigation |
|---|---|
| Transient upstream 5xx clobbers previously cached live models | Skip merging degraded `catalog` fallback when the provider already has cached entries; report in `failedProviders`. |
| Windows integration test hang on HTTP keep-alive / SIGTERM race | Set `Connection: close`, call `closeAllConnections?.()`, attach `once('exit')` before `kill`, unref timers, stub VM timers. |

## 4. Clarifications

### 4.1 Definition of connected providers for live search refresh

- **Question:** Which providers qualify as "connected" when Search triggers a live refresh?
- **Options:** 1. (Recommended) `providerHasConfiguredKey(name)` (keyed static/custom providers, signed-in OAuth providers, Ollama, and local loopback services); 2. Static API-key providers only — misses OAuth and local backends.
- **Selected:** `providerHasConfiguredKey(name)`.
- **Trade-off accepted:** Ollama is always probed (fast 1.5s loopback timeout when down).
- **asked:** resolved from code
- **resolved by:** `providerHasConfiguredKey` in `src/index.ts`.

## 5. Todos

- [x] **T1** Implement `queryProviderEndpoints({ connectedOnly })` and `POST /api/refresh-endpoint-models` `connectedOnly` support.
  - from: §3 | done when: connected providers refresh with per-provider timeouts, curation preserved, disconnected skipped | verify: `node --test tests/providers-cross-search.integration.test.mjs`
- [x] **T2** Fix live-refresh stale-cache re-injection in `fetchProviderEndpointModels` and Groq `LOCALROUTER_GROQ_API_KEY` lookup.
  - from: §3 | done when: retired live models drop on live refresh and Groq reads UI/PQC key | verify: `node --test tests/providers-cross-search.integration.test.mjs`
- [x] **T3** Add cross-provider search form and `searchAllProviderModels()` on `/config/providers`.
  - from: §3 | done when: rendered page parses cleanly and Search triggers connected-only refresh before filtering | verify: `node --test tests/ui-page-scripts-parse.test.mjs tests/providers-cross-search.integration.test.mjs`
- [x] **T4** Patch `ws` to `8.23.2` (`GHSA-37g9-w4hg-h9qr`), verify CI + Windows SSH tests, merge PR #47, and deploy live on Mac + Windows/WSL.
  - from: §3 | done when: 4/4 CI checks green, PR #47 merged (`9415a3f`), live `:11434/config/providers` serves search form on both hosts | verify: `gh pr view 47`

## 6. Verification

- `npm run build` — exit 0.
- `npm audit --audit-level=high` — 0 vulnerabilities (`ws@8.23.2`).
- `node scripts/check-english-only.mjs` — exit 0.
- `gh pr checks 47` — 4/4 green (`Security Audit`, `ubuntu-latest`, `macos-latest`, `windows-latest`).
- Direct Windows SSH test run on `peopleofthedawn.local` — 23/23 passed in 48s.

## 7. Open Decisions

- None.
