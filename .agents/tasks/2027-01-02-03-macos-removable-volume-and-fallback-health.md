# Task: Fix macOS Removable-Volume Prompts & Fallback Chain Health Diagnostics

- **Date:** 2027-01-02 (UTC 03)
- **Plan:** `.agents/plans/2027-01-02-03-macos-removable-volume-and-fallback-health.md`
- **Branch:** `fix/macos-removable-volume-and-fallback-health`
- **Worktree:** `../local-router-wt-removable-fallback`
- **Status:** done

## Verification

- `npm run build` (`tsc`): PASS
- `npm run build:desktop-server`: PASS (`local-router-server.cjs`, 3.21 MB)
- `node --test`: 100/100 tests PASS across `cli-subscription-bridge`, `failure-classification`, `pqc-status-no-python-engine-hang`, `auto-disable`, `health-registry`, `trajectories`, `fallback-degraded-tier2.integration`, `context-translator`, `fallback-config-api`, `desktop-bundle-smoke`, `pqc-drift.integration`, `pqc-persist.integration`, `providers-alphabetical-and-subscriptions`, `ui-page-scripts-parse`
- `npm run opsec:check`: PASS (0 active findings across 21 rules)
- `node scripts/check-english-only.mjs`: OK

## Root Causes Confirmed

1. macOS TCC `kTCCServiceSystemPolicyRemovableVolumes` repeated prompts on page navigation:
   - `/Applications/Local Router.app` is ad-hoc signed (`CDHash=e5ba5ea1...`) while macOS TCC holds stale CDHashes (`aba0ce75...` / `314351b8...`).
   - `resolveCliBinary('agy')` searched `~/.gemini/bin` (symlinked to `/Volumes/<external-drive>/migrated_data/dotfiles/gemini/bin/agy`) before `~/.local/bin/agy` (identical binary on internal SSD).
   - `/api/subscription-usage` had 45s/60s TTLs and awaited fresh `agy` probes synchronously on every page load of `/config/fallback` and `/config/providers`.
   - `/api/pqc/status`, `/api/pqc/custody`, and `/api/account/sync/status` spawned `pqc-secrets` synchronously on every page load even when `secrets.bundle.json` was unchanged.
2. Fallback chain recommendations & HTTP 503 `chain_exhausted`:
   - During a ~2.5-minute local network drop (`2027-01-02T02:38:58Z`–`02:41:18Z`), all HTTPS targets failed in 9–15ms with opaque `fetch failed` (`proxy_runtime`), and `agy` printed `"model ... is not recognized as a known model or custom model in settings"`, which was misclassified as permanent `upstream_model_not_found` for valid models `antigravity-gemini-4-neon-medium` and `antigravity-claude-sonnet-5-5-medium`.
   - `openrouter-muse-ember-1.1-free` was already removed from `fallback-models` but lingered as a ghost recommendation because `/api/chain/recommendations` did not filter against active enabled chain members.
   - `zenmux-glm-5.3-free` (nonexistent on ZenMux), `*-batch` steps (Batch API only), and `openrouter-nemotron-3.5-super-vl-free` (143h sustained failure) are genuine operator chain-cleanup advisories.
