# Task: OpenAI (ChatGPT / Codex) Provider, Fallback Routing & Leak-Free CLI Shim Toggles

- **Date (UTC):** `2026-12-29-03`
- **Branch:** `feat/openai-provider-and-cli-shim-toggles`
- **Worktree:** `../local-router-wt-openai-shims`
- **Plan:** `.agents/plans/2026-12-29-03-openai-provider-and-cli-shim-toggles.md`
- **Status:** `done` (PR ready for human review)

## Summary of Changes

1. **OpenAI (ChatGPT / Codex) OAuth & Dual-Mode Provider:**
   - Extended `src/oauth-providers.ts` with first-class `openai` OAuth support: PKCE browser login (`auth.openai.com/oauth/authorize`, loopback callback on `localhost:1455/auth/callback` bound to `127.0.0.1` + `::1` with CSRF state check and HTML-escaped errors), device-code login (`auth.openai.com/api/accounts/deviceauth/{usercode,token}` -> `auth.openai.com/codex/device`), manual headless redirect-URL completion (`POST /api/oauth/complete/openai`), automatic token refresh via `auth.openai.com/oauth/token` (fixing `refreshOAuthToken` dispatch by provider), `~/.codex/auth.json` host-session detection (including WSL interop and sticky logout suppression), JWT claim extraction (`chatgpt_account_id`, email, plan type, `exp`), and live model discovery (`chatgpt.com/backend-api/codex/models` + `~/.codex/models_cache.json` fallback).
   - Added `src/providers/openai-codex-wire.ts`: strict allowlist Chat Completions ↔ Codex Responses SSE translator (`instructions`, `input`, `store: false`, `stream: true`, `tools`, `tool_choice`, `reasoning`, `prompt_cache_key`, `text`; streaming `chat.completion.chunk` SSE and buffered `chat.completion` JSON; fail-closed HTTP 502 on `response.failed`).
   - Added `src/providers/openai.ts` supporting both ChatGPT / Codex subscription OAuth (`chatgpt.com/backend-api/codex/responses`) and static Platform `OPENAI_API_KEY` (`api.openai.com/v1/chat/completions`), statically registered in `STATIC_SPECIALIZED_PROVIDERS` and `fetchLiveProviderModels` for Desktop CJS bundling.
   - Registered `openai` in `src/provider-registry.ts`, `src/provider-model-registries.ts`, `src/provider-policy.ts`, `docs/caching/openai.txt`, `src/usage-policy-table.ts`, `src/provider-pricing.ts`, and regenerated `docs/providers.txt`.
   - Guarded key loading and `POST /api/keys` with `isLocalRouterPlaceholderKey` so Local Router's own `OPENAI_API_KEY="local-router"` / `"local-router-localhost-no-auth"` sentinels are never treated as real OpenAI keys.
   - Fixed model-lookup shadowing in `findModelInList` (`src/index.ts`) so explicit `provider/model` IDs like `openai/gpt-5.5` resolve to the named `openai` provider ahead of gateway entries (such as Kilo) whose bare upstream model slug happens to be `openai/gpt-5.5`.

2. **Leak-Free CLI Inference Shimming Toggles (Codex, Claude Code, Hermes, pi):**
   - Made `syncSystemAgentEnv()` (`src/agent-env-sync.ts`) harness-aware (`claudeEnabled`, `codexEnabled`), removing only Local Router's loopback URL / placeholder key values for disabled harness families from `env.sh`, WSL `env.sh`, and Windows User env while preserving any operator-owned personal keys or custom endpoints.
   - Updated `bin/lib/codex-runner.js`, `bin/lib/claude-runner.js`, and `bin/lib/cli-spawn.js` so disabled harnesses (or one-shot `LOCAL_ROUTER_NO_SHIM=1` / `LOCAL_ROUTER_BYPASS_CODEX=1` / `LOCAL_ROUTER_BYPASS_CLAUDE=1`) actively scrub stale inherited loopback/placeholder env vars in already-open shells.
   - Added unmanaged `~/.codex/config.toml` override detection in `src/agent-codex-config.ts` and fixed `src/agent-hermes-config.ts` to clean managed `providers.local-router` blocks from `profiles/context-*` / `profiles/consolidate-*` on disable.
   - Upgraded `/config/agents` (`src/ui/pages/agents.ts`, `src/ui/pages/layout.ts`) with inline quick Shim toggles on all 4 harness rows, per-harness env status badges (`shimmed` vs `clean (native)`), and Codex unmanaged-override notices.
   - Added `localrouter agents <status|enable|disable> [claude|codex|hermes|pi|all] [--model <id>] [--json]` in `bin/localrouter.js` and updated `bin/agents-doctor.js`.

## Verification

- `npm run build && npm run build:desktop-server` — clean (0 TS errors; `local-router-server.cjs` 3.05 MB passed Express constructor integrity check).
- Targeted tests (`tests/openai-oauth-and-wire.test.mjs`, `tests/agent-harness.integration.test.mjs`, `tests/agent-proxy-interception.test.mjs`, `tests/agent-hermes-pi-config.test.mjs`, `tests/provider-policy-docs.test.mjs`, `tests/provider-policy-matrix.test.mjs`, `tests/model-context-metadata.test.mjs`, `tests/oauth-logout-suppression.test.mjs`, `tests/oauth-nonblocking-boot.test.mjs`, `tests/ui-page-scripts-parse.test.mjs`, `tests/desktop-bundle-smoke.test.mjs`, `tests/usage-policy.test.mjs`): 117/117 PASS.
- Clean-HOME check (`tests/antigravity-auth-platform-detect.test.mjs`, `tests/inbound-auth.test.mjs`): 30/30 PASS.
- Full `npm test`: 603/619 passed on host HOME (13 skipped; 1 test updated for `listOAuthProviders`, 2 pre-existing host-HOME env assertions verified passing 30/30 in clean HOME).
- `npm run opsec:check`: PASS (0 active findings across 21 rules).
- `node scripts/check-english-only.mjs`: OK.
- `node --test tests/opsec-ci.test.mjs`: 9/9 PASS.
- Not live-tested against production `auth.openai.com` / `chatgpt.com` (requires operator's interactive ChatGPT browser login; verified end-to-end against local mock Codex Responses & OAuth harness).
