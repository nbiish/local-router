---
plan_format: ainish/plan/v1
slug: openai-provider-and-cli-shim-toggles
date: 2026-12-29
status: done
branch: feat/openai-provider-and-cli-shim-toggles
worktree: ../local-router-wt-openai-shims
task_record: .agents/tasks/2026-12-29-03-openai-provider-and-cli-shim-toggles.md
operator: user
---

# Plan: OpenAI (ChatGPT / Codex) Provider, Fallback Integration & Leak-Free CLI Shim Toggles

## 1. Problem

Local Router currently ships 24 built-in catalog providers (including OAuth providers `antigravity`, `github-copilot`, and `cursor`), but has no `openai` provider and no ChatGPT / Codex OAuth login configuration. Operators with a ChatGPT / Codex subscription (or OpenAI Platform key) cannot authenticate OpenAI in `/config/providers`, discover its models, or include `openai/*` models in `local-router/fallback-models`.

In addition, turning Local Router inference shimming OFF for Codex CLI (or Claude Code / Hermes / pi) currently leaks Local Router's own routing environment: `src/agent-env-sync.ts` unconditionally exports both `OPENAI_*` and `ANTHROPIC_*` loopback/placeholder variables into `~/.config/local-router/env.sh` and Windows User env even when those harnesses are disabled, `bin/lib/codex-runner.js` and `bin/lib/claude-runner.js` pass stale inherited loopback/placeholder env vars straight through to the real CLIs when disabled, and `src/agent-hermes-config.ts` does not clean up managed `providers.local-router` entries in Hermes `context-*`/`consolidate-*` profiles when disabled. This breaks native subscriptions for users who want to toggle Local Router shimming off for Codex or other CLI tools.

## 2. Threat Model

Assets protected: operator ChatGPT / OpenAI OAuth tokens (`access_token`, `refresh_token`, `account_id`), optional PQC-stored `OPENAI_API_KEY`, and local CLI harness execution (`codex`, `claude`, `hermes`, `pi`). Realistic risks: (1) OAuth token leakage to logs, trajectories, HTTP responses, or git; (2) Local Router's own placeholder `OPENAI_API_KEY="local-router"` exported by `env.sh` being mistaken for a real OpenAI API key, falsely marking `openai` configured and failing fallback stages with 401; (3) disabling Codex/Claude shimming leaving loopback env vars active (hijacking native subscriptions) or conversely deleting a user's real personal `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`; (4) CSRF or XSS on the localhost:1455 OAuth PKCE callback listener. Mitigations: loopback-only callback listener with cryptographic `state` validation and HTML escaping; `0600` credential persistence with SHA-256-prefix-only logout markers; placeholder-key exclusion at every env/key boundary; surgical removal/scrubbing of env vars ONLY when their value matches Local Router's loopback URL or placeholder key; fail-closed error handling on upstream auth/parse failures.

## 3. Anchor Facts

- `src/provider-registry.ts` lists 24 providers and has no `openai` entry.
- `src/oauth-providers.ts` supports `antigravity`, `github-copilot`, and `cursor` (`OAuthProviderId`); `refreshOAuthToken` currently dispatches on `authType === 'oauth-pkce'` (which would erroneously route OpenAI PKCE to Google unless dispatched by `provider`).
- `src/index.ts` statically registers specialized providers in `STATIC_SPECIALIZED_PROVIDERS` (required for `scripts/bundle-desktop-server.mjs` single-file CJS bundling) and reads env keys via `providerEnvKeyValue()` without filtering `local-router` placeholders.
- `tests/provider-policy-docs.test.mjs` requires every `PROVIDER_REGISTRY` entry to have a row in `src/provider-policy.ts` citing an existing `docs/caching/<slug>.txt` with `Last verified: YYYY-MM-DD`.
- ChatGPT / Codex OAuth uses public PKCE client `app_EMoamEEZ73f0CkXaXp7hrann`, `https://auth.openai.com/oauth/authorize` (`http://localhost:1455/auth/callback`, scopes `openid profile email offline_access`), `https://auth.openai.com/oauth/token`, device auth at `https://auth.openai.com/api/accounts/deviceauth/{usercode,token}` (`https://auth.openai.com/codex/device`), host session at `~/.codex/auth.json`, models at `https://chatgpt.com/backend-api/codex/models?client_version=...`, and strict-allowlist Responses SSE at `https://chatgpt.com/backend-api/codex/responses` (`model`, `instructions`, `input`, `store: false`, `stream: true`, `tools`, `tool_choice`, `reasoning`, `prompt_cache_key`, `text`, plus `ChatGPT-Account-Id` header).
- `src/agent-env-sync.ts` unconditionally writes all 7 `ANTHROPIC_*` + `OPENAI_*` exports regardless of `claudeCode.enabled` / `codex.enabled`; `bin/lib/codex-runner.js` and `bin/lib/claude-runner.js` do not scrub stale loopback/placeholder env vars when disabled.

## 4. Plan

### Goals

1. **OpenAI Provider + ChatGPT / Codex OAuth & API Key Support:**
   - Add `openai` to `OAuthProviderId` in `src/oauth-providers.ts`: PKCE browser login (`localhost:1455/auth/callback` bound to loopback `127.0.0.1` + `::1`), headless device-code flow (`POST /api/oauth/login/openai` `{ flow: "device" }`), manual redirect-URL completion (`POST /api/oauth/complete/openai`), automatic token refresh (`auth.openai.com/oauth/token`), `~/.codex/auth.json` host-session auto-detection (with sticky logout suppression and WSL interop), and live model discovery (`chatgpt.com/backend-api/codex/models` + `~/.codex/models_cache.json` fallback).
   - Add `src/providers/openai-codex-wire.ts`: bidirectional Chat Completions ↔ ChatGPT Codex Responses SSE adapter (strict allowlist body translation, streaming `chat.completion.chunk` SSE and buffered non-streaming `chat.completion` JSON, reasoning summary, tool calls, multimodal images, usage/cache/reasoning tokens, fail-closed `response.failed`/`error` handling).
   - Add `src/providers/openai.ts` and register it in `STATIC_SPECIALIZED_PROVIDERS`, `src/provider-registry.ts`, `src/provider-model-registries.ts`, `src/provider-policy.ts`, `docs/caching/openai.txt`, `src/usage-policy-table.ts`, and `src/provider-pricing.ts`.
   - Support dual-mode auth on `openai`: active ChatGPT OAuth session routes via `chatgpt.com/backend-api/codex/responses` (subscription cost band); otherwise a real static `OPENAI_API_KEY` from PQC vault/env routes via `https://api.openai.com/v1/chat/completions`. Never treat `local-router` / `local-router-localhost-no-auth` as a real API key.
2. **Fallback Chain Configuration & Execution:**
   - Make `openai/*` models discoverable, toggleable in `/config/providers`, addable via `+ Fallback` and `/config/fallback` "Add Model to Chain" into `local-router/fallback-models` (and custom chains), and executable across `/v1/chat/completions`, `/v1/responses`, `/v1/messages`, `/api/chat`, and `/api/generate` with failover on quota/429/401/5xx.
3. **Leak-Free CLI Inference Shimming Toggles (Codex + Claude Code + Hermes + pi):**
   - Make `syncSystemAgentEnv()` harness-aware (`claudeEnabled`, `codexEnabled`): write `ANTHROPIC_*` only when Claude interception is enabled and `OPENAI_*` only when Codex interception is enabled; cleanly strip only local-router loopback/placeholder values for disabled harnesses from `~/.config/local-router/env.sh`, WSL `env.sh`, and Windows User env (preserving any operator-owned real keys or custom URLs).
   - Update `bin/lib/codex-runner.js` and `bin/lib/claude-runner.js` to scrub stale inherited local-router loopback/placeholder env vars when interception is OFF (or when `LOCAL_ROUTER_NO_SHIM=1` / `LOCAL_ROUTER_BYPASS_CODEX=1` / `LOCAL_ROUTER_BYPASS_CLAUDE=1` is set), so already-open shells immediately fall back to native subscriptions.
   - Detect unmanaged top-level local-router/ollama overrides in `~/.codex/config.toml` and surface an actionable warning in `/api/agents-proxy/status` and `/config/agents` when Codex interception is disabled.
   - Fix `src/agent-hermes-config.ts` so disabling Hermes also cleans up managed `providers.local-router` entries in `profiles/context-*` and `profiles/consolidate-*`.
   - Upgrade `/config/agents` with quick inline inference-shimming ON/OFF toggles for all 4 managed harnesses (Claude Code, Codex CLI, Hermes Agent, pi CLI) plus clear native-subscription guidance, and add `localrouter agents <status|enable|disable> [claude|codex|hermes|pi|all] [--model <id>] [--json]` CLI commands.

### Non-goals

- Do not silently mutate the operator's `router-settings.json` fallback chain or hand-authored lines outside managed blocks in `~/.codex/config.toml`.
- Do not touch the unrelated dirty `.agents/`/`github/` rules sync files on `main`.

## 5. Todos

- [x] **T1** Implement OpenAI / ChatGPT OAuth (PKCE, device code, host `~/.codex/auth.json` detection, refresh, model discovery, sticky logout) in `src/oauth-providers.ts` and `src/routes/config-api.ts`.
- [x] **T2** Implement `src/providers/openai-codex-wire.ts` and `src/providers/openai.ts`, wire Codex Responses execution + placeholder-key guard in `src/index.ts`.
- [x] **T3** Register `openai` in `src/provider-registry.ts`, `src/provider-model-registries.ts`, `src/provider-policy.ts`, `docs/caching/openai.txt`, `src/usage-policy-table.ts`, and `src/provider-pricing.ts`.
- [x] **T4** Make `src/agent-env-sync.ts`, `src/agent-harness-status.ts`, `src/agent-codex-config.ts`, `src/agent-hermes-config.ts`, `bin/lib/codex-runner.js`, and `bin/lib/claude-runner.js` cleanly toggle inference shimming ON/OFF without leaking loopback/placeholder env vars.
- [x] **T5** Update `/config/providers`, `/config/agents`, `src/ui/pages/layout.ts`, `bin/localrouter.js`, and `bin/agents-doctor.js` for OpenAI OAuth login (browser PKCE + device code) and per-harness inference shimming toggles.
- [x] **T6** Add focused unit + integration tests (`tests/openai-oauth-and-wire.test.mjs`, extend `tests/agent-proxy-interception.test.mjs` / `tests/agent-harness.integration.test.mjs`) and run full build, desktop bundle, test suite, and OpSec gate.

## 6. Verification

- `npm run build && npm run build:desktop-server` — zero TS errors, desktop bundle passes integrity check.
- `node --test tests/openai-oauth-and-wire.test.mjs tests/provider-policy-docs.test.mjs tests/provider-policy-matrix.test.mjs tests/oauth-logout-suppression.test.mjs tests/oauth-nonblocking-boot.test.mjs tests/agent-proxy-interception.test.mjs tests/agent-hermes-pi-config.test.mjs tests/agent-harness.integration.test.mjs tests/ui-page-scripts-parse.test.mjs tests/desktop-bundle-smoke.test.mjs` — all pass.
- `npm test` — full integration suite passes.
- `npm run opsec:check` & `node scripts/check-english-only.mjs` — clean, zero findings.
