---
task_id: 2026-12-29-22-unified-subscriptions-and-alphabetical-providers
date: 2026-12-29
status: done
branch: feat/unified-subscriptions-and-alphabetical-providers
worktree: ../local-router-wt-unified-subscriptions
plan: .agents/plans/2026-12-29-22-unified-subscriptions-and-alphabetical-providers.md
---

# Task: Unified Subscription Providers PR, Alphabetical Provider Organization & Copilot Balanced Auto Mode

## Summary

Combined PR #99 (`feat/openai-provider-and-cli-shim-toggles`) and PR #101 (`feat/cli-subscription-bridges-copilot-antigravity`) cleanly onto `origin/main` (`f5dbef7`), organized the Providers section alphabetically A–Z across APIs and `/config/providers`, ensured Antigravity, Cursor, GitHub Copilot, and OpenAI always appear in the Providers catalog for live endpoint model review, and defaulted GitHub Copilot `auto` to balanced mode (`--auto-tier balance`) with retired `auto:efficiency` removed.

## Key Changes

- **Merged PR #99 (`03c976e`) & PR #101 (`eac5bf0`):** Resolved merge conflicts in `package.json`, `src/index.ts`, `src/usage-policy-table.ts`, `tests/usage-policy.test.mjs`, and `.agents/comms/2026-12-29-team.md` while keeping all security guards intact (`isLocalRouterPlaceholderKey`, `COPILOT_ALLOW_PROCESS_SPAWN=0`, `agy` strict deny-all settings, Windows `.cmd` metacharacter checks).
- **Copilot Balanced Auto Mode:** Updated `src/cli-subscription-bridge.ts`, `src/provider-model-registries.ts`, and `src/index.ts` so `github-copilot-auto` defaults to `--auto-tier balance` (overrideable via `LOCAL_ROUTER_COPILOT_AUTO_TIER`), retired `auto:efficiency` is rejected and removed, and `COPILOT_BALANCED_AUTO_NOTE` is surfaced across `/api/provider-configs`, `/api/subscription-usage`, and `/config/providers`.
- **Alphabetical Providers & Full Subscription Visibility:**
  - Cached alphabetical sorting in `readCatalogProviderSummaries()` / `allProviderSummaries()` (O(1) on the hot path, avoiding repeated `Intl.Collator` allocations).
  - Sorted `listOAuthProviders()` (`antigravity`, `cursor`, `github-copilot`, `openai`), `/api/subscription-usage` (`antigravity`, `cursor`, `github-copilot`, `openai`), `#providerSelect`, `#catalog`, `#oauthProviderList`, and `#cliSubscriptionUsagePanel` A–Z.
  - Added `ensureMissingProvidersSeededInCache()` at boot so upgraded machines missing newly added providers (e.g. `openai`) seed their registry entries **unchecked** without mutating `curatedEndpointModelKeys`, and removed `if (models.length === 0) continue;` in `renderCurationCatalog()` so every provider remains visible with accurate OAuth/CLI status pills, HTML-escaped `subscriptionNote`, and `🔄 Fetch live` endpoint review.
  - Updated `fetchOAuthProviderModels()` so `antigravity` forces fresh `agy models` discovery on explicit refresh and `cursor` preserves `cursor-auto` alongside live `AvailableModels` entries.

## Verification

- `npm run build && npm run docs:providers && npm run build:desktop-server`: exit 0 (`local-router-server.cjs` 3.15 MB, `docs/providers.txt` regenerated).
- Clean-HOME full test suite (`npm test` across 80 files / 637 tests): 624 passed, 13 expected skips, 0 failures (including new `tests/providers-alphabetical-and-subscriptions.test.mjs` and updated `tests/cli-subscription-bridge.test.mjs`, `tests/antigravity-auth-platform-detect.test.mjs`, `tests/fallback-persist-edits.test.mjs`, `tests/provider-keys.integration.test.mjs`).
- `npm run opsec:check`: PASS (0 active findings across 21 rules).
- `node scripts/check-english-only.mjs`: OK.
- Live ephemeral server verification (`PORT=19434`): confirmed 27/27 providers strictly A–Z across `/api/provider-configs` and `/api/model-curation`, live `agy` (23 models, 2 quota groups), `cursor`, `github-copilot` (`defaultAutoTier: 'balance'`), `openai`, and live `POST /v1/chat/completions` for `github-copilot-auto` returning HTTP 200 (`BALANCED_OK`).
