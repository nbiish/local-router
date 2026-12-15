# Task: Cross-Provider Model Search with Connected-Provider Live Refresh

- **Date (UTC):** 2026-12-15 17:22Z (closed 19:00Z)
- **Status:** done
- **Branch:** `feat/providers-cross-search` (merged via PR #47 at `9415a3f`, branch & worktree deleted)
- **PR:** https://github.com/nbiish/local-router/pull/47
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
- `package-lock.json` (`d2723ad`):
  - Bumped `ws` from `8.21.0` to `8.23.2` to resolve high-severity advisory `GHSA-37g9-w4hg-h9qr` so `Security Audit` passes (`npm audit --audit-level=high`: 0 vulnerabilities).
- `tests/providers-cross-search.integration.test.mjs` & `package.json` (`c098092`, `77ada18`):
  - Added integration + client-flow tests covering connected-only live refresh, disconnected-provider skipping, live additions/removals, curation preservation, outage cache preservation, and the `/config/providers` search UI flow.
  - Hardened Windows teardown (`Connection: close`, `closeAllConnections?.()`, pre-registered `once('exit')`, unref'd delays, stubbed VM timers) to eliminate keep-alive/exit-race hangs on Windows.

## Verification

- **GitHub Actions (PR #47 @ `77ada18` -> merged `9415a3f`):** 4/4 green — `Security Audit / audit` (12s), `ubuntu-latest` (2m38s), `windows-latest` (3m32s), `macos-latest` (6m33s).
- **macOS local:** `npm run build`, `npm audit --audit-level=high` (0 vulns), `node scripts/check-english-only.mjs`, and 22/22 targeted tests + WebSocket suite passed; live service restarted under supervisor (PID `45514`) and read-back verified `catalogSearchForm`, `catalogSearchBtn`, `searchAllProviderModels` on `http://127.0.0.1:11434/config/providers`.
- **Windows / WSL (`peopleofthedawn.local`):** Direct SSH test run passed 23/23 targeted tests in 48s; temp worktree removed; `D:\Code\local-router` & `D:\Workspace\local-router` fast-forwarded to `9415a3f` and rebuilt; WSL service restarted via `local-router-ensure.service` (PID `961144`) and read-back verified from both WSL `curl` and Windows `Invoke-WebRequest`.
