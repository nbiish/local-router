# Task: First-Party CLI/ADK Subscription Bridges for GitHub Copilot Auto & Google Antigravity

- **Date (UTC):** `2026-12-29-19`
- **Branch:** `feat/cli-subscription-bridges-copilot-antigravity`
- **Worktree:** `../local-router-wt-cli-subscriptions`
- **Plan:** `.agents/plans/2026-12-29-19-cli-subscription-bridges-copilot-antigravity.md`
- **Status:** `done` (PR ready for human review)

## Summary of Changes

1. **Unified First-Party CLI/ADK Subscription Bridge (`src/cli-subscription-bridge.ts`, `src/cli-auto-bridge.ts`):**
   - Replaced legacy buffered `-p` argv Copilot execution with hardened `child_process.spawn` (`shell: false`), `stdin` prompt transport (eliminating `E2BIG` / Windows 32 KB argv truncation on long agent threads), per-call isolated empty temp working directory, and loopback shim scrubbing.
   - **GitHub Copilot CLI (`copilot`):** Supports `auto`, `auto:efficiency`, `auto:balance`, `auto:intelligence` (`--auto-tier`), and explicit CLI slugs when `copilot` CLI is signed in; enforces `COPILOT_ALLOW_PROCESS_SPAWN=0`, `--available-tools ""`, `--disable-builtin-mcps`, `--no-custom-instructions`, `--no-ask-user`, `--no-auto-update`, `--disallow-temp-dir`; parses NDJSON live for incremental SSE streaming (`assistant.message_delta`), resolved model (`session.auto_mode_resolved.chosenModel`), and real token usage (`session.usage_checkpoint`); guards against passing `--reasoning-effort` to `--model auto`.
   - **Google Antigravity CLI (`agy`):** Routes `antigravity/*` through the signed-in first-party `agy` CLI (`--input-format stream-json --output-format stream-json --disable-slash-commands --no-server --settings <temp-deny-all-json>`) with fail-closed `toolPermission: "strict"` and `permissions.deny` covering `command(*)`, `read_file(*)`, `write_file(*)`, `read_url(*)`, `execute_url(*)`, `mcp(*)`; discovers live entitled models via `agy models` (handling non-TTY single-tab and TTY multi-space formats); monitors separate 5-hour and weekly quota buckets (`Gemini Models` vs `Claude and GPT models`) via `agy usage --json` and emits exact `Retry-After` headers from ISO-8601 `reset_time` on bucket exhaustion; avoids `--effort` conflict on effort-suffixed slugs.
   - **Deterministic Tool-Call Bridge:** Translates OpenAI `tools[]`, `tool_choice`, `assistant.tool_calls`, and `tool` result messages cleanly across CLI bridges and validates returned `tool_calls` fail-closed against the caller's declared tool allowlist (both non-streaming JSON and streaming SSE).
   - **Pre-First-Token Streaming Failover:** Streaming CLI invocations wait for the first content delta before committing HTTP 200 SSE, so rate-limit/quota/auth errors return structured failures (`upstream_http_quota` / `upstream_http_rate_limit` / `upstream_http_auth` / `upstream_model_not_found`) with `Retry-After` headers for immediate `healthRegistry` cooldown and `fallback-models` cascade.

2. **Router, Registry, Usage Policy, API & UI Integration:**
   - Removed duplicate `runCopilotAutoBridge` and dead `runCliAuto` block in `src/index.ts`; wired unified dispatch, CLI auth detection (respecting sticky logout markers), `fetchLiveProviderModels()` static-provider priority for Desktop CJS bundling, `catalogHealthSnapshot()`, `probeFirstFallbackTargetReachability()`, `writeProviderEndpointsDoc()`, and non-blocking boot warming (`warmCliSubscriptionBridgesAsync()`).
   - Updated `src/provider-model-registries.ts` (`github-copilot` `auto` + `auto:efficiency|balance|intelligence` with 200K/64K/tools/reasoning specs; live Antigravity Gemini 4 Neon/Carbon/Helium/Hydrogen, Orchestrator, and Claude Opus/Sonnet 5.5 entries while keeping legacy rows).
   - Updated `src/oauth-providers.ts` so `fetchOAuthProviderModels('antigravity')` prefers live `agy models`, `fetchOAuthProviderModels('github-copilot')` always preserves `auto` and auto-tier entries, and `getOAuthStatus` reflects signed-in CLI sessions.
   - Updated `src/usage-policy-table.ts` (`github-copilot` and `antigravity` as `subscription` with 5h rolling window + 15-30m adaptive re-probe + published resets) and `src/usage-policy.ts` (`parseResetHint` parses ISO-8601 reset timestamps).
   - Added `GET /api/subscription-usage` (`src/routes/config-api.ts`) and live CLI bridge / 5h & weekly quota panels on `/config/providers` and `/config/fallback` (`src/ui/pages/providers.ts`, `src/ui/pages/fallback.ts`, `src/ui/pages/layout.ts`).

## Verification

- `npm run build && npm run build:desktop-server`: PASS (0 TS errors; `local-router-server.cjs` 3.06 MB built cleanly).
- Clean-HOME targeted suite (`tests/antigravity-auth-platform-detect.test.mjs`, `tests/cli-subscription-bridge.test.mjs`, `tests/cli-auto-bridge.test.mjs`, `tests/usage-policy.test.mjs`, `tests/oauth-logout-suppression.test.mjs`, `tests/ui-page-scripts-parse.test.mjs`, `tests/desktop-bundle-smoke.test.mjs`, `tests/opsec-ci.test.mjs`): 77/77 PASS.
- Full `npm test` in clean HOME (all 76 integration/unit test files): 607 passed, 0 failed, 13 skipped (pre-existing opt-in live probes).
- `npm run opsec:check`: PASS (0 active findings across 21 rules).
- `node scripts/check-english-only.mjs`: OK.
- Live end-to-end smoke test against ephemeral worktree server using real signed-in `copilot` (1.0.129) and `agy` (1.6.5) CLIs:
  1. `GET /api/health`: 200 serving.
  2. `GET /api/subscription-usage?refresh=1`: detected signed-in `copilot` CLI, signed-in `agy` CLI, 23 live Antigravity models, and both `Gemini Models` + `Claude and GPT models` 5h/weekly quota groups.
  3. `POST /v1/chat/completions` (`github-copilot-auto`, `stream: true`): token-by-token live SSE (`mai-code-2-flash`, real usage, `[DONE]`) in 5.3s (down from 15.96s legacy bridge).
  4. `POST /v1/chat/completions` (`github-copilot-auto`, `tools` + `tool_choice: "required"`): valid OpenAI `finish_reason: "tool_calls"` in 4.8s.
  5. `POST /v1/chat/completions` (`antigravity/gemini-4-hydrogen-low`, `stream: true`, `reasoning_effort: "high"`): live SSE + conflict-free effort guard in 4.5s.
  6. `POST /v1/chat/completions` (`antigravity/gemini-4-hydrogen-low`, `tools` + `tool_choice: "required"`): valid OpenAI `finish_reason: "tool_calls"` in 5.1s.
  7. `POST /v1/chat/completions` (`local-router/fallback-models` with forced step-1 failure -> `github-copilot-auto`): clean failover answered 200 by `github-copilot/auto` in 5.9s.

## Deliberately Not Done / Residual Risks

- Did not mutate operator's `~/.config/local-router/router-settings.json` (designating Copilot Auto / Antigravity models in `fallback-models` stays strictly opt-in).
- Did not touch open PR #99 (`feat/openai-provider-and-cli-shim-toggles`) or unrelated dirty post-checkout rules-sync files.
- Did not install live changes into `/Applications/Local Router.app` (PR awaits human review/merge first).
- First expected failure mode if upstream CLIs change: JSONL event schema or flag rename in future `copilot` / `agy` releases, which fails closed into structured error + fallback cascade rather than hanging or returning silent empty 200s.
