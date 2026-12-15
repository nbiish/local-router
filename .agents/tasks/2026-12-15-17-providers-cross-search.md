# Task: Cross-Provider Model Search with Connected-Provider Live Refresh

- **Date (UTC):** 2026-12-15 17:22Z
- **Status:** done
- **Branch:** `feat/providers-cross-search`
- **Plan:** `.agents/plans/2026-12-15-17-providers-cross-search-live-refresh.md`

## What Changed

- `src/index.ts`:
  - Added `queryProviderEndpoints({ connectedOnly })` with per-provider `withTimeout` protection, sanitized per-provider refresh results (`providerResults`), and cache preservation on transient upstream `/models` failures.
  - Updated `providerRegistryModels` / `fetchProviderEndpointModels` so live refreshes (`source === 'live'`) union only static registry pins (`PROVIDER_MODEL_REGISTRY`) and do not re-inject stale previously-cached live rows when upstream drops a model.
- `src/routes/config-api.ts`:
  - Extended `POST /api/refresh-endpoint-models` to accept `{ connectedOnly?: boolean }` (validated as boolean, default `false`), returning `connectedOnly`, `refreshedProviders`, `liveProviders`, `failedProviders`, and `providerResults` while keeping `preservedSelection: true` and `deselectedCount: 0`.
- `src/providers/groq.ts`:
  - Resolved `LOCALROUTER_GROQ_API_KEY || GROQ_API_KEY` and `LOCAL_ROUTER_PROVIDER_GROQ_BASE_URL` so UI/PQC-saved Groq keys work on live refresh.
- `src/ui/pages/providers.ts` & `src/ui/pages/layout.ts`:
  - Promoted `#catalogSearch` into a dedicated, always-visible cross-provider search form (`#catalogSearchForm`, `#catalogSearch`, `#catalogSearchBtn`, `#catalogSearchClearBtn`, `#catalogSearchStatus`) on `/config/providers`.
  - Enabled multi-token cross-provider matching across provider slug, provider display name, model ID, display name, and upstream model ID (plus archived section filtering).
  - Wired clicking **Search** (or submitting the search form) to `searchAllProviderModels()`, which calls `POST /api/refresh-endpoint-models` with `{ connectedOnly: true }`, reloads the catalog, applies the search filter across all providers, and renders a live refresh + match count summary.
  - Fixed `refreshEndpointModels()` button text restoration and accurate curation-preserved toast copy.
- `tests/providers-cross-search.integration.test.mjs` & `package.json`:
  - Added integration + client-flow tests covering connected-only live refresh, disconnected-provider skipping, live additions/removals, curation preservation, outage cache preservation, and the `/config/providers` search UI flow.

## Verification

- `npm run build` (`tsc`): exit 0
- `node --test --test-concurrency=1 tests/ui-page-scripts-parse.test.mjs tests/providers-cross-search.integration.test.mjs tests/model-curation.integration.test.mjs tests/curation-merge-guard.integration.test.mjs tests/model-context-boot.integration.test.mjs tests/wafer-discovery.test.mjs tests/provider-keys.integration.test.mjs`: 22 pass, 0 fail, 1 skipped (absent external skill script `probe.mjs`)
- `node scripts/check-english-only.mjs`: verified clean
