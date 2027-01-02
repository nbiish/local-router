# Plan: Fix macOS Removable-Volume Prompts & Fallback Chain Health Diagnostics

- **Date:** 2027-01-02 (UTC 03)
- **Branch:** `fix/macos-removable-volume-and-fallback-health`
- **Status:** done

## Objective

1. Stop `Local Router.app` from repeatedly triggering macOS TCC `kTCCServiceSystemPolicyRemovableVolumes` prompts and stalling UI page loads when navigating between `/config/*` pages.
2. Fix false/stale fallback-chain health recommendations and opaque `fetch failed` diagnostics exposed during transient network blips.

## Threat Model

We are protecting desktop app availability, macOS TCC boundaries, PQC secret-name visibility (names only, never values), and truthful fallback routing/health state.
- Binary selection (`resolveCliBinary`) continues to search only explicit env overrides, `PATH`, and fixed standard install directories, preferring local-disk realpaths over `/Volumes/...` on macOS without allowing arbitrary search paths.
- PQC store name caching (`listNamesFromStoreDir`) caches only secret names (never values) keyed on `(dir, mtimeMs, size, bin)` and invalidates immediately when the bundle stat changes or on `pqcResync()`/key write.
- Antigravity error downgrade applies strictly when `classifyCliBridgeError` produces `upstream_model_not_found` for `"not recognized as a known model"` AND the exact model slug is present in live-discovered `agyModelsCache`; genuinely unknown slugs still fail fast as `upstream_model_not_found`.
- Chain recommendations filtering only suppresses advisories for models already absent from or disabled in `fallbackModelStore[routeId]`, leaving routing and guards unchanged.
- `proxy_runtime` cause formatting routes through `sanitizeDiagnosticText()` so no secrets or query tokens leak into logs or trajectories.

## Scope

1. `src/cli-subscription-bridge.ts`:
   - Prefer local-disk binaries over `/Volumes/...` realpaths on `darwin` in `resolveCliBinary` and order `~/.local/bin` / standard local directories ahead of `~/.gemini/bin`.
   - Raise subscription probe TTLs (`BINARY_CACHE_TTL_MS` 5m, `STATUS_CACHE_TTL_MS` 5m, `USAGE_CACHE_TTL_MS` 5m, `MODELS_CACHE_TTL_MS` 15m) and make `getSubscriptionUsageSummary({ refresh: false })` return cached Antigravity status/usage/models immediately with background stale-while-revalidate refresh instead of blocking page navigation.
   - Downgrade Antigravity `"not recognized as a known model"` errors to transient `upstream_http_unavailable` (503) when the exact model slug is confirmed valid in `agyModelsCache`.
2. `src/index.ts`:
   - Cache `listNamesFromStoreDir` secret names (never values) per `(dir, mtimeMs, size, bin)` and clear on `pqcResync()` / PQC persistence writes so page switches (`/config/providers`, `/config/fallback`, `/config/account`) avoid synchronous `pqc-secrets` spawns when the bundle is unchanged.
   - Surface sanitized `error.cause` (`code`/`message`) on `proxy_runtime` (`fetch failed`) errors so local DNS/network drops are distinguishable from upstream faults.
3. `src/routes/config-api.ts`:
   - Filter `/api/chain/recommendations` against active, enabled steps in `fallbackModelStore[routeId]` so already-removed or disabled steps (such as `openrouter-muse-ember-1.1-free`) do not linger as ghost recommendations.
   - Clarify permanent-error recommendation text when prior successes exist in history (`0 successes in this streak`).
4. Regression tests in `tests/cli-subscription-bridge.test.mjs` and a focused unit test for recommendation filtering / `proxy_runtime` cause formatting.

## Verification

- `npm run build`
- `node --test tests/cli-subscription-bridge.test.mjs tests/pqc-status-no-python-engine-hang.test.mjs tests/auto-disable.test.mjs tests/health-registry.test.mjs tests/trajectories.test.mjs tests/fallback-config-api.test.mjs`
- Targeted new regression tests for all 4 code fixes.
- Verify no secrets, unintended files, or unrelated diffs in `git diff`.

## Todos

- [x] Implement CLI binary local-volume preference, SWR caching, and Antigravity offline-catalog guard in `src/cli-subscription-bridge.ts`
- [x] Implement PQC name-list mtime cache and `proxy_runtime` cause reporting in `src/index.ts`
- [x] Filter ghost/disabled recommendations in `src/routes/config-api.ts`
- [x] Add regression tests, build, and run verification suite
- [x] Open PR to `main` and record close state
