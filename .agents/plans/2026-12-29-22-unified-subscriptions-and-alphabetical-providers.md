---
plan_format: ainish/plan/v1
slug: unified-subscriptions-and-alphabetical-providers
date: 2026-12-29
status: done
branch: feat/unified-subscriptions-and-alphabetical-providers
worktree: ../local-router-wt-unified-subscriptions
task_record: .agents/tasks/2026-12-29-22-unified-subscriptions-and-alphabetical-providers.md
operator: user
---

# Plan: Unified Subscription Providers PR, Alphabetical Provider Organization & Copilot Balanced Auto Mode

## 1. Problem

Two open feature PRs currently split the operator's multi-subscription stack:
- **PR #99 (`feat/openai-provider-and-cli-shim-toggles`)** adds the OpenAI ChatGPT/Codex OAuth provider and leak-free CLI shim toggles, and currently has merge conflicts with `origin/main` (`v1.2.28`).
- **PR #101 (`feat/cli-subscription-bridges-copilot-antigravity`)** adds the hardened GitHub Copilot `auto` and Google Antigravity `agy` CLI subscription bridges with 5h/weekly quota tracking and fallback-models failover.

In addition, the Providers configuration page (`/config/providers`) has three usability and clarity gaps:
1. Providers are listed in arbitrary insertion order (`wafer-serverless`, `zenmux`, `nebius`, …) instead of alphabetical order, making it hard to find a provider without searching.
2. Newly added or 0-cached subscription providers (`antigravity`, `cursor`, `github-copilot`, `openai`) can be hidden from the Providers catalog (`seedRegistryCatalogIfNeeded()` exits early on upgraded machines where `catalogMigrationVersion === 2`, and `renderCurationCatalog()` skips any provider group with `models.length === 0`), preventing operators from reviewing current available models from those toolings' endpoints even when a subscription tier restricts runtime execution.
3. On the operator's GitHub Copilot subscription tier, Copilot only allows `auto` mode on **balanced** (`--auto-tier balance`), and live verification confirmed `copilot 1.0.129` rejects `--auto-tier efficiency` (`"The efficiency Auto profile is no longer available"`).

## 2. Threat Model

Assets protected: operator OAuth/CLI credentials (OpenAI ChatGPT/Codex, Antigravity `agy`, GitHub Copilot `copilot`, Cursor), host shell/filesystem during headless CLI execution, and operator-authored `router-settings.json` / curation selections. Risks: (1) seeding missing registry providers silently enabling unreviewed models into served `/v1/models`; (2) XSS in new inline provider restriction/subscription notes rendered in `/config/providers`; (3) merge-conflict regressions dropping security guards (`isLocalRouterPlaceholderKey`, `COPILOT_ALLOW_PROCESS_SPAWN=0`, `agy` deny-all `permissions.deny`, or Windows `.cmd` metacharacter checks). Controls: missing providers seed strictly **unchecked** into `endpointModelsCache` (preserving `curatedEndpointModelKeys` and `operatorClearedProviders`); every UI string escaped via `escapeHtml()`; full regression + OpSec + cross-platform CI matrix verification before opening the PR for human merge approval.

## 3. Anchor Facts

- PR #99 (`b6251c7`) conflicts with `origin/main` (`f5dbef7`) only in `bin/localrouter.js`, `package.json`, and `src/routes/config-api.ts`.
- PR #101 (`6b79939`) is cleanly mergeable against `origin/main` with 8/8 green CI checks.
- Live `copilot 1.0.129`: `--auto-tier efficiency` errors (`"The efficiency Auto profile is no longer available. Set --auto-tier to balance or intelligence."`), while `--auto-tier balance` succeeds cleanly.
- `allProviderSummaries()` in `src/index.ts` drives `/api/provider-configs`, `/api/model-curation`, `/api/provider-models`, `#providerSelect`, and `#catalog`.
- `renderCurationCatalog()` in `src/ui/pages/layout.ts` currently executes `if (models.length === 0) continue;`, hiding providers with empty caches.

## 4. Plan

### Goals

1. **Unified Integration Branch (PR #99 + PR #101 on latest `origin/main`):**
   - Integrate all of PR #99 (OpenAI ChatGPT/Codex OAuth + dual-mode API key + leak-free CLI shims) and PR #101 (hardened Copilot & Antigravity CLI bridges + quota failover + Windows spawn guards) cleanly onto `origin/main` (`f5dbef7`) with zero regressions.
2. **Alphabetical Provider Organization:**
   - Sort `allProviderSummaries()` alphabetically (case-insensitive by display name / canonical slug) so `/api/provider-configs`, `/api/model-curation`, `/api/provider-models`, `#providerSelect`, `#catalog`, and `provider-endpoints.md` are consistently A → Z.
   - Sort OAuth provider cards (`renderOAuthProviderCards()`, `loadOAuthProviders()`) and CLI subscription usage summaries alphabetically (`antigravity`, `cursor`, `github-copilot`, `openai`).
3. **Full Visibility & Live Endpoint Model Review for Antigravity, Cursor, GitHub Copilot, and OpenAI:**
   - Add `ensureMissingProvidersSeededInCache()` at boot so newly added providers (like `openai`) and missing subscription providers seed their curated models into `endpointModelsCache` **unchecked** (never silently mutating `curatedEndpointModelKeys`).
   - Stop hiding 0-model provider groups in `renderCurationCatalog()`; render every provider section in alphabetical order with accurate OAuth/CLI/API-key status pills, a `🔄 Fetch live` button wired to that tooling's live endpoint, and an empty-state hint when 0 models are cached.
   - Surface honest inline subscription/endpoint notes in each subscription provider's catalog header (`antigravity`, `cursor`, `github-copilot`, `openai`) and include `openai` in `/api/subscription-usage` and `#cliSubscriptionUsagePanel`.
4. **Copilot Balanced Auto Mode Default & Note:**
   - Default `github-copilot-auto` to `--auto-tier balance` (overrideable via `LOCAL_ROUTER_COPILOT_AUTO_TIER`, allowlisted to `balance` | `intelligence`).
   - Remove the retired `auto:efficiency` registry row and explicitly document/display that the operator's Copilot subscription tier allows **`auto` mode on balanced (`--auto-tier balance`) only**, while still exposing Copilot endpoint models below for review.

### Non-goals

- Do not self-merge the PR (per `AGENTS.md`: open PR, achieve green CI across all 8 checks, await human approval to merge onto `main`).
- Do not silently mutate the operator's `~/.config/local-router/router-settings.json` or auto-check newly seeded models into `curatedEndpointModelKeys`.

## 5. Todos

- [x] **T1** Cut fresh worktree off `origin/main` and author unified integration plan.
- [x] **T2** Integrate PR #99 (`feat/openai-provider-and-cli-shim-toggles`) and PR #101 (`feat/cli-subscription-bridges-copilot-antigravity`) cleanly onto `origin/main`.
- [x] **T3** Sort providers alphabetically across backend APIs and `/config/providers` UI (`#providerSelect`, `#catalog`, `#oauthProviderList`, `#cliSubscriptionUsagePanel`).
- [x] **T4** Guarantee Antigravity, Cursor, GitHub Copilot, and OpenAI always appear in the Providers section with live endpoint model review and accurate OAuth/CLI status + restriction notes.
- [x] **T5** Default Copilot `auto` to balanced mode (`--auto-tier balance`), remove retired `auto:efficiency`, and document the balanced-tier restriction clearly across registry, API, and UI.
- [x] **T6** Add/update regression tests, run full `npm run build`, `npm run build:desktop-server`, clean-HOME `npm test`, OpSec, English-only, and live verification.
- [x] **T7** Record task/memory/COMMS entries, push branch, open unified PR superseding #99 and #101, and verify 8/8 green CI.

## 6. Verification

- `npm run build && npm run build:desktop-server`
- `HOME=$(mktemp -d) npm test` (all 77+ integration & unit test files, 0 failures)
- `npm run opsec:check && node scripts/opsec-gate.mjs --staged && node scripts/check-english-only.mjs`
- `gh pr checks <N> --watch` (8/8 green across Ubuntu, macOS, Windows, OpSec, Security Audit, license guard)

## 7. Residual Risks & Superseding PRs

- This unified PR supersedes open PR #99 and open PR #101; once merged by the operator, #99 and #101 can be closed and stale worktrees pruned.
- Live endpoint refreshes for `openai`, `cursor`, `github-copilot`, and `antigravity` depend on each tooling's upstream auth/CLI contract; failures fall back cleanly to cached/registry models without dropping the provider section from `/config/providers`.
