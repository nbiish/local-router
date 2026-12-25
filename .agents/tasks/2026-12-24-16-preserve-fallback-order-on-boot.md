# TASK 2026-12-24-16 — Preserve Fallback Order on Boot & Desktop PQC Lookup

- **Plan:** `.agents/plans/2026-12-24-16-preserve-fallback-order-on-boot.md`
- **Branch:** `fix/preserve-fallback-order-on-boot`
- **Worktree:** `../local-router-worktrees/fix-preserve-fallback-order-on-boot`
- **Status:** in_progress
- **Started (UTC):** 2026-12-24T16:27Z

## Objective

Stop Local Router from silently reordering operator-authored `fallback-models` chains by cost tier
at boot (and pushing the overwritten order to multi-device cloud sync), ensure `Export chain` and
the Fallback UI save cleanly from live state, fix `getPqcBinPath()` so packaged desktop bundles
locate `pqc-secrets` to load stored provider keys, and release `v1.2.14`.

## Scope

- `src/pqc-bin-path.ts`, `src/index.ts`, `src/routes/config-api.ts`, `src/ui/pages/layout.ts`
- `tests/fallback-persist-edits.test.mjs`
- `.agents/` coordination records

## Verification Log

- Live `:11434` chain restored to operator's exact 21-step order (`rev 82`, `updatedAt: 2026-12-24T16:26:59.230Z`), synced to 2 verified devices via PQC cloud sync, and mirrored to checkout `router-settings.json`.
- `npm run build` (`tsc`) passed with 0 errors.
- Targeted suites (`fallback-persist-edits`, `fallback-topology`, `fallback-single-source`, `config-location`, `fallback-cloud-sync`, `fallback-route-floor-limits`, `ui-page-scripts-parse`): 59/59 passed.
- Full `npm test` in isolated `HOME`: 553/553 passed (+ 13 skipped); `tests/pqc-persist.integration.test.mjs` requires host `uv` cache and passed 1/1 under host `HOME` (554/554 total, 0 failures).
- `npm run build:desktop-server` built `local-router-server.cjs` (2.77 MB); live smoke test copied to an isolated temp directory outside the repo with minimal `PATH="/usr/bin:/bin"` verified `/api/pqc/status` (`bundleLoaded: true`, `error: null`, `18` providers loaded), `/v1/models/local-router/fallback-models` (`context_length: 1000000`, `max_output_tokens: 131072`), `/api/config/fallback/export` matching live chain, and unchanged `fallbackMeta` after boot.
- `npm run opsec:check`: PASS (0 active findings across 21 rules).
- `node scripts/check-english-only.mjs`: OK.
- `npm run verify:plans`: 0 errors and 0 warnings on `.agents/plans/2026-12-24-16-preserve-fallback-order-on-boot.md`.
- PR ready for operator review/approval to bump `v1.2.14`, merge onto `main`, and cut desktop release.
