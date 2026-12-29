---
plan_format: ainish/plan/v1
slug: cli-subscription-bridges-copilot-antigravity
date: 2026-12-29
status: done
branch: feat/cli-subscription-bridges-copilot-antigravity
worktree: ../local-router-wt-cli-subscriptions
task_record: .agents/tasks/2026-12-29-19-cli-subscription-bridges-copilot-antigravity.md
operator: user
---

# Plan: First-Party CLI/ADK Subscription Bridges for GitHub Copilot Auto & Google Antigravity in Fallback Tooling

## 1. Problem

Operators running long-lived coding agents through `local-router/fallback-models` want to designate and draw down usage across multiple configured subscriptions (OpenAI via PR #99, GitHub Copilot `auto` and Copilot CLI models, Google Antigravity `agy` CLI models, Z.ai, Cursor) across hourly / 5-hour / weekly quota windows while keeping subscription usage strictly inside each vendor's official first-party CLI/ADK runtime.

Measured live on macOS (`v1.2.28`, 2026-12-29):
1. **GitHub Copilot `auto` (`github-copilot-auto`)**:
   - `runCopilotAutoBridge()` in `src/index.ts` shadows `runCliAuto()` in `src/cli-auto-bridge.ts` (dead duplicate code), passes prompts via `-p` argv (vulnerable to `E2BIG` / Windows 32 KB command-line limits on long agent histories), does not isolate the CLI (took 15.96 s spawning 4 user MCP servers + skills + custom instructions), buffers all output instead of streaming SSE, fabricates token usage, drops `body.tools` / `tool_calls` completely, lacks `contextLength` / `outputTokens` / `supportsReasoning` registry specs (defaulting to 64 K / 4 K / no reasoning dial and getting skipped/degraded in `fallback-models`), and maps all failures to generic HTTP 502 instead of rate-limit / quota / reset-aware cooldowns.
2. **Google Antigravity (`antigravity/*`)**:
   - `src/providers/antigravity.ts` attempts direct HTTP calls to `https://generativelanguage.googleapis.com/v1beta/openai` using a scraped IDE OAuth token; live test against `antigravity-gemini-3.7-flash` failed and cascaded away to `zai-glm-5.4`.
   - The official `google-antigravity` Python SDK only authenticates with `GEMINI_API_KEY` or Vertex AI (not Antigravity subscription quotas).
   - The official first-party `agy` CLI (`1.6.5`) exposes `agy login --status`, `agy models` (22 live entitled models: Gemini 4 Neon/Carbon/Helium/Hydrogen, Orchestrator, Claude Opus/Sonnet 5.5), `agy usage --json` (exact 5-hour and weekly `remaining_fraction` + ISO-8601 `reset_time` per bucket: `Gemini Models` vs `Claude and GPT models`), and `agy --input-format stream-json --output-format stream-json` (2.01 s round-trip, live `text_delta` streaming, exact token counts).

## 2. Threat Model

Assets protected: operator subscription credentials (GitHub Copilot CLI keyring/session, Antigravity `agy` Google OAuth session, Cursor CLI session), host filesystem and shell during headless CLI inference, and operator-authored fallback chains (`router-settings.json`). Realistic risks: (1) prompt injection in untrusted code/tool outputs coercing `copilot` or `agy` into executing local shell commands, reading/writing files, or calling MCP tools; (2) shell or argv injection / command-line truncation on large multi-turn agent prompts; (3) credential leakage into logs, responses, or trajectories; (4) unauthorized tool-call spoofing or silent downgrade when quotas exhaust. Mitigations: `child_process.spawn` with `shell: false` and static argv arrays; prompts delivered strictly via `stdin` (never shell-interpolated or unbounded argv); per-call isolated empty temp working directory; fail-closed local-tool containment (`COPILOT_ALLOW_PROCESS_SPAWN=0`, `--available-tools ""`, `--disable-builtin-mcps`, `--no-custom-instructions`, `--no-ask-user`, `--no-auto-update`, `--disallow-temp-dir` for Copilot; `--disable-slash-commands`, `--no-server`, and temp `--settings` JSON with `agentMode: ""`, `toolPermission: "strict"`, `enableTerminalSandbox: true`, `allowNonWorkspaceAccess: false`, `permissions.deny: ["command(*)", "read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)", "mcp(*)"]` for Antigravity); deterministic allowlist-validated `tool_calls` translation against the caller's declared `body.tools`; zero new third-party npm dependencies; strictly opt-in user designation in `fallback-models` (never mutating `router-settings.json`).

## 3. Anchor Facts

- Live `copilot 1.0.129`: `COPILOT_ALLOW_PROCESS_SPAWN=0 copilot --model auto --output-format json --no-custom-instructions --disable-builtin-mcps --no-ask-user --no-auto-update --available-tools "" --disallow-temp-dir` accepts prompts on `stdin`, emits NDJSON (`session.auto_mode_resolved`, `assistant.message_delta`, `assistant.message`, `session.usage_checkpoint`, `result`), ran in 3.8 s (904 ms API), and supports `--auto-tier (efficiency|balance|intelligence)` and `--reasoning-effort`.
- Live `agy 1.6.5`: `agy login --status`, `agy models`, `agy usage --json`, and `agy --model <slug> --input-format stream-json --output-format stream-json --disable-slash-commands --no-server --print-timeout <Ns> --settings <file>` accept `{"event":"user","message":{"content":"..."}}` on `stdin`, emit NDJSON (`init`, `step_update.text_delta`, `result.usage`), and ran in 2.01 s.
- Open PR #99 (`feat/openai-provider-and-cli-shim-toggles`) adds the OpenAI ChatGPT/Codex OAuth provider separately; this PR branches cleanly off `origin/main` and isolates new logic in `src/cli-subscription-bridge.ts` to keep parallel integration clean.
- `health-registry.ts` immediately parks a member on strike 1 when `decideCooldown()` receives a `header` (`Retry-After` / `x-ratelimit-reset`) or rolling subscription window exhaustion, and automatically reclaims capacity via half-open re-probes once the cooldown expires.

## 4. Plan

### Goals

1. **Unified First-Party CLI/ADK Subscription Bridge (`src/cli-subscription-bridge.ts` + `src/cli-auto-bridge.ts`)**:
   - Hardened, non-blocking, cross-platform binary discovery and auth detection for `copilot`, `agy`, and `cursor-agent` (with TTL caching and `LOCAL_ROUTER_{COPILOT,AGY,CURSOR}_BIN` overrides).
   - Real-time NDJSON streaming (`ReadableStream` -> OpenAI SSE `chat.completion.chunk` + non-streaming `chat.completion` JSON) with real token usage (`prompt_tokens`, `completion_tokens`, `total_tokens`, cached/reasoning details) and Copilot resolved-model metadata (`session.auto_mode_resolved.chosenModel`).
   - Full multi-turn prompt serialization (system, user, multimodal text extraction, assistant `tool_calls`, `tool` results) + deterministic, allowlist-validated OpenAI `tools` / `tool_choice` <-> `tool_calls` bridge so long-running agents (Codex, Claude Code, Hermes, pi) can run full tool loops through Copilot Auto and Antigravity models while keeping local CLI execution completely disabled.
   - Live Antigravity model discovery (`agy models` parser) and live 5-hour / weekly bucket-aware quota preflight (`agy usage --json` parser, separating `Gemini Models` vs `Claude and GPT models`), emitting exact `Retry-After` seconds from `reset_time` on exhaustion.
   - Deterministic CLI error classifier (`upstream_http_rate_limit`, `upstream_http_quota`, `upstream_http_auth`, `upstream_model_not_found`, `upstream_http_unavailable`) with reset timestamp/duration extraction for both Copilot and Antigravity.
2. **Router, Registry, and Multi-Subscription Cooldown Integration**:
   - Replace duplicate `runCopilotAutoBridge` + dead `runCliAuto` block in `src/index.ts` with clean dispatch to `src/cli-subscription-bridge.ts` for:
     - `github-copilot` (`auto`, `auto:efficiency`, `auto:balance`, `auto:intelligence`, plus CLI-mode fallback for other Copilot models when `copilot` CLI is configured and API OAuth is absent or `LOCAL_ROUTER_COPILOT_CLI_MODE=all`);
     - `antigravity` (all Antigravity models via `agy` CLI when `agy` is installed/signed in, falling back to legacy API only if `agy` is unavailable and an explicit API key is present);
     - `cursor` (`auto`).
   - Upgrade `PROVIDER_MODEL_REGISTRY` (`src/provider-model-registries.ts`) for `github-copilot` (`auto` + `auto:efficiency|balance|intelligence` with real `contextLength: 200000`, `outputTokens: 64000`, `supportsTools: true`, `supportsReasoning: true`) and `antigravity` (modern Gemini 4 Neon/Carbon/Helium/Hydrogen, Orchestrator, Claude Opus/Sonnet 5.5 entries while preserving legacy IDs for compatibility).
   - Wire `fetchOAuthProviderModels('antigravity')` (`src/oauth-providers.ts`) to prefer live `agy models` discovery when `agy` is signed in, and wire `providerHasConfiguredKey()`, `providerConfigs()`, `catalogHealthSnapshot()`, `probeFirstFallbackTargetReachability()`, and `writeProviderEndpointsDoc()` in `src/index.ts` to recognize signed-in `copilot` and `agy` CLI sessions cleanly.
   - Update `src/usage-policy-table.ts` and `src/usage-policy.ts` so `github-copilot` and `antigravity` use `class: 'subscription'` with 5-hour rolling window + exact reset-header/ISO-date parsing (`parseResetHint` supports ISO timestamps and human reset dates), enabling smooth hourly/5h/weekly failover across multiple subscriptions.
3. **Live Subscription Usage API & UI Visibility**:
   - Add `GET /api/subscription-usage` (`src/routes/config-api.ts`) returning non-secret CLI bridge availability, account labels, Antigravity 5h/weekly bucket remaining percentages & reset times, and active subscription cooldown states.
   - Surface compact live CLI bridge & quota status in `/config/providers` and `/config/fallback` (`src/ui/pages/providers.ts`, `src/ui/pages/fallback.ts`, `src/ui/pages/layout.ts`) so operators can easily check models and designate them into `local-router/fallback-models`.

### Non-goals

- Do not silently edit the operator's `~/.config/local-router/router-settings.json` fallback chain.
- Do not add external npm SDK packages (`@microsoft/copilot-sdk`, etc.) when the installed first-party CLIs provide the exact same authenticated runtime with zero supply-chain footprint.
- Do not touch unrelated dirty `.agents/` / `.github/` rules-sync files from post-checkout hooks.

## 5. Todos

- [x] **T1** Cut clean worktree off `origin/main` and author plan with threat model.
- [x] **T2** Implement `src/cli-subscription-bridge.ts` and update `src/cli-auto-bridge.ts` (Copilot JSONL streaming, Antigravity `agy` stream-json, stdin prompt transport, fail-closed tool isolation, deterministic `tools` <-> `tool_calls` bridge, `agy models` & `agy usage --json` parsers, quota/reset classifier).
- [x] **T3** Wire `src/index.ts`, `src/oauth-providers.ts`, `src/provider-model-registries.ts`, `src/usage-policy-table.ts`, and `src/usage-policy.ts`.
- [x] **T4** Add `GET /api/subscription-usage` in `src/routes/config-api.ts` and live CLI bridge / quota display in `/config/providers` and `/config/fallback`.
- [x] **T5** Add comprehensive unit & integration tests (`tests/cli-subscription-bridge.test.mjs`, update `tests/cli-auto-bridge.test.mjs`, `tests/usage-policy.test.mjs`, `tests/ui-page-scripts-parse.test.mjs`).
- [x] **T6** Run full `npm run build`, `npm run build:desktop-server`, targeted + full `npm test`, `npm run opsec:check`, `node scripts/check-english-only.mjs`, plus live end-to-end verification of `github-copilot-auto` and `antigravity` (including streaming, tool-call roundtrip, and fallback failover) against the built worktree server.
- [x] **T7** Record `.agents/tasks/` + `.agents/comms/` + `.agents/memories/`, push branch, and open PR.

## 6. Verification

- `npm run build && npm run build:desktop-server`
- `node --test tests/cli-subscription-bridge.test.mjs tests/cli-auto-bridge.test.mjs tests/usage-policy.test.mjs tests/fallback-topology.test.mjs tests/antigravity-auth-platform-detect.test.mjs tests/ui-page-scripts-parse.test.mjs tests/desktop-bundle-smoke.test.mjs`
- `npm test`
- `npm run opsec:check && node scripts/check-english-only.mjs`
- Live local server test (ephemeral port on built worktree server) proving real end-to-end inference for `github-copilot-auto` (chat + streaming + tool call), `antigravity/gemini-4-hydrogen-low` (chat + streaming + tool call), `/api/subscription-usage`, and `local-router/fallback-models` failover on simulated/real quota exhaustion.

## 7. Residual Risks & Parallel Integration

- **PR #99 integration:** Open PR #99 (`feat/openai-provider-and-cli-shim-toggles`) adds the OpenAI ChatGPT/Codex OAuth provider separately. This branch isolates new CLI bridge logic in `src/cli-subscription-bridge.ts` so PR #99 and this PR can merge cleanly in either order (with trivial additive merges in `src/usage-policy-table.ts` and `src/index.ts`).
- **CLI contract drift:** Both `copilot` (`--output-format json`) and `agy` (`--input-format stream-json --output-format stream-json`, `usage --json`, `models`) are actively evolving CLIs; if a vendor renames an event key or flag, the bridge fails closed (never returning silent empty HTTP 200) and cascades to the next member in `local-router/fallback-models`.
- **Tool-call fidelity:** Because both CLIs run with all host tools disabled for blast-radius containment, external OpenAI `tools[]` are translated via a strict sentinel JSON envelope validated against the caller's declared tool allowlist. Models that ignore the sentinel formatting on a complex turn fall back to plain-text responses rather than executing unauthorized actions.

