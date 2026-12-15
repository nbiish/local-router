# Plan: Cross-Provider Model Search with Connected-Provider Live Refresh (`local-router`)

- **Date (UTC):** 2026-12-15 17:17Z
- **Repo:** `nbiish/local-router`
- **Branch:** `feat/providers-cross-search`
- **Worktree:** `/Volumes/1tb-sandisk/code-external/local-router-worktrees/lr-providers-search`

## Threat Model

- **Assets protected:** Provider API keys & OAuth credentials (memory + PQC bundle), operator curation selection (`model-source-config.json`), fallback chains (`router-settings.json`), and loopback-only config UI integrity.
- **Adversaries:** Untrusted upstream model metadata / search strings attempting XSS in the config UI; slow/unresponsive upstream endpoints attempting to stall UI search; accidental destructive curation wipe or key leakage into refresh diagnostics.
- **Worst realistic outcome if wrong:** Clicking Search wipes curated selections, hangs indefinitely on an unresponsive provider, leaks secrets in error diagnostics, or renders unescaped HTML from upstream model names.

## Design

1. **Backend connected-provider live refresh (`src/index.ts`, `src/routes/config-api.ts`, `src/providers/groq.ts`):**
   - Extend endpoint refresh helper to support `connectedOnly: boolean` (filtering `allProviderSummaries()` via `providerHasConfiguredKey(summary.name)` — covering keyed built-in & custom providers, authenticated OAuth providers, Ollama, and local loopback services).
   - Guard every provider fetch in bulk refresh with `withTimeout(..., PROVIDER_ENDPOINT_REFRESH_TIMEOUT_MS, ...)` so one stalled upstream cannot block search.
   - Return structured, sanitized per-provider refresh metadata (`refreshedProviders`, `liveProviders`, `failedProviders`, `providerResults` with `{ provider, count, source, ok, note? }`) on `POST /api/refresh-endpoint-models` while staying 100% backward-compatible with existing callers.
   - Preserve existing cached models for a provider if a transient upstream fetch fails (`source === 'catalog'` with fetch-error note) and the provider already has cached entries, instead of overwriting live models with a smaller fallback.
   - Never wipe or auto-enable curated selections (`preservedSelection: true`, `deselectedCount: 0`).
   - Fix `src/providers/groq.ts` to read `process.env.LOCALROUTER_GROQ_API_KEY || process.env.GROQ_API_KEY` (and `LOCAL_ROUTER_PROVIDER_GROQ_BASE_URL` if set) so UI/PQC-saved Groq keys work during live refresh.

2. **Providers & Models UI (`src/ui/pages/providers.ts`, `src/ui/pages/layout.ts`):**
   - Promote `#catalogSearch` into a dedicated, always-visible cross-provider search bar (`#catalogSearchForm`, `#catalogSearch`, `#catalogSearchBtn`, `#catalogSearchClearBtn`, `#catalogSearchStatus`) in the `Providers, Keys & Models` card.
   - Support instant live filtering as you type (`oninput`), matching across provider slug, provider display name, model ID, display name, and upstream model ID with multi-token matching (and filtering archived rows when a search is active).
   - Clicking **Search** (or pressing Enter) invokes `searchAllProviderModels()`: disables the Search button with progress state, calls `POST /api/refresh-endpoint-models` with `{ connectedOnly: true }`, reloads the catalog with refreshed live models, re-applies the latest search query across all providers, and renders a clear result + refresh status summary (including live vs fallback counts and any refresh errors).
   - Keep `🔄 Refresh All Provider Models` working accurately (fixing its stale post-click button label and inaccurate "all toggled off" toast text).

3. **Tests (`tests/providers-cross-search.integration.test.mjs`, `package.json`):**
   - Integration test proving `POST /api/refresh-endpoint-models` with `{ connectedOnly: true }`:
     - Refreshes live models from connected providers (picking up newly added live models and dropping removed ones).
     - Skips disconnected providers (verifies disconnected mock upstream is never hit).
     - Preserves existing curation selections (`preservedSelection: true`, `deselectedCount: 0`).
     - Preserves existing cached models if a connected provider's `/models` endpoint temporarily errors.
   - Rendered UI & client script verification proving `/config/providers` renders the cross-provider search form, Search button, refresh-on-search handler, multi-token cross-provider matching, and valid JS syntax (`tests/ui-page-scripts-parse.test.mjs`).

## Verification

- `npm run build`
- `node --test tests/ui-page-scripts-parse.test.mjs tests/providers-cross-search.integration.test.mjs tests/model-curation.integration.test.mjs tests/provider-keys.integration.test.mjs`
- `node scripts/check-english-only.mjs` (if present)
- Verify git diff, push feature branch, open PR targeting `main`.
