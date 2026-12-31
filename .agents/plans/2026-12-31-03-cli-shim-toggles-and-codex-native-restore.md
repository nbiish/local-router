---
plan_format: ainish/plan/v1
slug: cli-shim-toggles-and-codex-native-restore
date: 2026-12-31
status: done
branch: feat/cli-shim-toggles-and-codex-native-restore
worktree: ../local-router-wt-cli-shim-toggles
task_record: .agents/tasks/2026-12-31-03-cli-shim-toggles-and-codex-native-restore.md
operator: user
---

# Plan: Per-CLI Agent Shim Toggles, Specialized Configurations & Clean Native Codex Restore

## 1. Problem

Operators toggling CLI agent shimming ON and OFF in Local Router (`/config/agents`) still hit broken native subscriptions and OAuth blocks:

1. **Codex CLI (`~/.codex/config.toml`):**
   - Local Router only writes/removes its fenced `[model_providers.local-router]` block and `~/.codex/local-router.config.toml`. It neither supports switching top-level `~/.codex/config.toml` (`global` mode for Codex.app / Orca / IDEs) nor cleans up legacy/unmanaged Local Router or Ollama overrides (`model_provider = "ollama"` / `"local-router"`, `model = "local-router/..."`, placeholder `OPENAI_API_KEY` inside `[shell_environment_policy.set]`) when Codex interception is toggled OFF.
   - Because `~/.codex/config.toml` remains pinned to `model_provider = "ollama"`, Orca refuses to add a Codex OAuth account (`Orca cannot add a Codex OAuth account while ~/.codex/config.toml pins the custom provider "ollama"`) and native ChatGPT/Codex subscriptions stay broken.
   - `[model_providers.local-router]` currently emits `env_key = "OPENAI_API_KEY"`, which causes Codex CLI 0.180+ launched from GUI apps (without `env.sh`) to fail with missing `OPENAI_API_KEY`, even though `requires_openai_auth = false` works cleanly with zero placeholder API keys.
   - `bin/lib/codex-runner.js` and `src/agent-harness-status.ts` do not recognize legacy `~/.local/bin/codex` wrapper scripts (`CODEX_WRAPPER_GUARD` / `enforces local-router/`), causing the shim to chain into stale wrappers instead of the real `@openai/codex` binary; `codex-runner.js` also injects `-c` provider overrides even on `codex login`/`logout`/`--version`/`--help`.
2. **Claude Code CLI (`~/.claude/settings.json`):**
   - No specialized config manager exists for `~/.claude/settings.json`. Operators running Claude Code inside IDEs/Orca cannot opt into managed `settings.json` routing, and any stale loopback `ANTHROPIC_BASE_URL` / placeholder `ANTHROPIC_AUTH_TOKEN` inside `settings.json` is neither detected nor cleaned on toggle OFF.
3. **Hermes Agent (`~/.hermes/config.yaml` + profiles):**
   - Disabling Hermes removes `providers.local-router`, but never restores prior native `model.provider` / `model.default` / `model.base_url` in root `config.yaml` or `context-*` / `consolidate-*` profiles, leaving dangling `provider: local-router` defaults.
4. **pi CLI (`~/.pi/agent/models.json` + `settings.json`):**
   - Toggling pi ON/OFF manages only `models.json`, never offering reversible `defaultProvider` / `defaultModel` management or cleaning stale `local-router` / `ollama`+`local-router/*` defaults in `~/.pi/agent/settings.json`.
5. **Setup & Boot env drift:**
   - `scripts/setup-platform.mjs` unconditionally exports both `OPENAI_*` and `ANTHROPIC_*` into `env.sh` and Windows User env even when those harnesses are disabled.

## 2. Threat Model

Assets protected: operator native subscriptions & OAuth sessions (ChatGPT/Codex in `~/.codex/auth.json` and Orca, Claude Pro/Max in `~/.claude/`, Hermes and pi provider configs/keys), personal API keys (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, custom keys), and local CLI execution integrity. Realistic threats: (1) broad config rewrites clobbering unrelated user tables/hooks/permissions or deleting real personal API keys; (2) snapshot store persisting secrets; (3) path traversal, TOML/YAML injection, or non-loopback SSRF via API payloads; (4) partial/corrupt writes breaking CLI startup. Mitigations: surgical section-aware TOML/YAML/JSON editors that ONLY touch Local Router loopback/placeholder values; strictly non-secret `0600` atomic snapshot store (provider/model IDs only, zero keys/tokens); strict loopback URL and model ID allowlist validation; fail-closed error handling on malformed config files or unknown harness/mode enum values.

## 3. Anchor Facts

- `codex-cli 0.180.0` verified with `--strict-config doctor`: `[model_providers.local-router]` with `requires_openai_auth = false` passes config parse, auth (`OpenAI auth is not required for the active model provider`), and HTTP reachability with `OPENAI_API_KEY` completely unset.
- Removing top-level `model_provider` (or setting `"openai"`) satisfies Orca's Codex OAuth requirement and passes `codex --strict-config doctor` with default provider `openai`.
- Existing tests (`tests/agent-proxy-interception.test.mjs`, `tests/agent-hermes-pi-config.test.mjs`, `tests/agent-harness.integration.test.mjs`, `tests/agent-shims.test.mjs`) lock backwards-compatible default behavior (`routingMode: 'profile'` preserves native `model = "gpt-5.3-codex"`, `syncProfiles: true` for Hermes, `models.json` merge for pi).

## 4. Plan

### Goals

1. **Shared Reversible Native-Config Snapshot Store (`src/agent-native-snapshots.ts`):**
   - Atomic `0600` JSON store at `~/.config/local-router/harness-native-snapshots.json` recording non-secret native routing fields (Codex top-level `model_provider`/`model`, Hermes root & profile `model` provider/default/base_url/api_mode, pi `settings.json` `defaultProvider`/`defaultModel`) before Local Router overrides them, and restoring them on toggle OFF. Never persists secrets or keys.
2. **Specialized Reversible Config Managers for All 4 CLI Agents:**
   - **Codex (`src/agent-codex-config.ts`):**
     - Switch managed `[model_providers.local-router]` to `requires_openai_auth = false` (no fake `OPENAI_API_KEY` required).
     - Add `routingMode: 'profile' | 'global'` (`'profile'` default preserves backwards compatibility and keeps top-level `config.toml` native for Orca/Codex.app; `'global'` writes managed top-level `model_provider = "local-router"` + `model` after snapshotting native settings).
     - Add surgical `cleanCodexLocalRouterOverrides()` / `setCodexTopLevelRouting()` so toggling Codex OFF (or invoking explicit native cleanup) removes managed blocks, cleans legacy `model_provider = "ollama"|"local-router"`, `model = "local-router/..."`, and `[shell_environment_policy.set]` placeholder `OPENAI_API_KEY`, and restores any snapshotted native settings without touching any other TOML table or real key.
     - Detect legacy `~/.local/bin/codex` wrapper scripts (`CODEX_WRAPPER_GUARD`) and report them in status.
   - **Claude Code (`src/agent-claude-config.ts`):**
     - Add `routingMode: 'shim' | 'settings'` (`'shim'` default uses `env.sh` + `bin/claude`; `'settings'` also syncs managed loopback `env` keys in `~/.claude/settings.json`).
     - Detect and surgically clean stale loopback/placeholder `ANTHROPIC_*` / `CLAUDE_CODE_AUTO_MODE_SERVER` keys in `~/.claude/settings.json` on toggle OFF or explicit cleanup while preserving hooks, permissions, model, and real keys.
   - **Hermes (`src/agent-hermes-config.ts`):**
     - Add `setDefaultModel?: boolean` (default `false`; when `true`, switches root `model.provider`/`model.default` to `local-router` after snapshotting native root `model:`).
     - Snapshot & restore native `model:` blocks for both root `config.yaml` and synced `context-*` / `consolidate-*` profiles on toggle OFF; detect and clean dangling root `provider: local-router` / loopback `base_url` / placeholder `api_key`.
   - **pi (`src/agent-pi-config.ts`):**
     - Add `setDefaultModel?: boolean` (default `false`; when `true`, sets `defaultProvider: "local-router"` and `defaultModel` in `~/.pi/agent/settings.json` after snapshotting native defaults).
     - Detect and clean stale `local-router` / `ollama`+`local-router/*` defaults in `settings.json` on toggle OFF or explicit cleanup, restoring saved native defaults.
3. **CLI Shims, Status, API, UI & Setup:**
   - Update `bin/lib/codex-runner.js` to use `requires_openai_auth=false`, skip injecting overrides for `login`/`logout`/`--version`/`--help`/`completion`/`update` or explicit `--profile`/`-p`, and skip legacy `codex-wrapper` scripts when locating the real `codex` binary.
   - Update `src/config-persistence.ts`, `src/agent-harness-status.ts`, `src/routes/config-api.ts` (including `POST /api/agents-proxy/clean-native`), `src/ui/pages/agents.ts`, `src/ui/pages/layout.ts`, `bin/localrouter.js` (`enable`/`disable`/`clean`/`status` with `--mode`/`--set-default`), `bin/agents-doctor.js`, and `scripts/setup-platform.mjs` (harness-aware `env.sh` sync instead of unconditional export).
   - Reconcile stale `env.sh` on startup if `env.sh` already exists on disk and disagrees with `agent-proxy-config.json`.
4. **Tests & Verification:**
   - Expand unit & integration tests covering all 4 specialized configs, snapshot/restore round-trips, legacy `ollama`/placeholder cleanup, `codex-runner.js` bypass/subcommands/legacy-wrapper skip, `POST /api/agents-proxy/clean-native`, UI script parsing, desktop CJS bundle smoke test, `npm run opsec:check`, and `node scripts/check-english-only.mjs`.

### Non-goals

- Never delete user files outside Local Router's managed config/profile paths (e.g., report legacy `~/.local/bin/codex` wrapper rather than deleting it automatically).
- Never modify unrelated dirty files on local `main` or overwrite `/Applications/Local Router.app`.

## 5. Todos

- [x] **T1** Create `src/agent-native-snapshots.ts` and `src/agent-claude-config.ts`.
- [x] **T2** Upgrade `src/agent-codex-config.ts`, `src/agent-hermes-config.ts`, `src/agent-pi-config.ts`, and `src/config-persistence.ts` with specialized routing modes, `requires_openai_auth = false`, snapshot/restore, and clean native override remediation.
- [x] **T3** Update `bin/lib/codex-runner.js`, `src/agent-harness-status.ts`, `scripts/setup-platform.mjs`, and boot `env.sh` reconciliation in `src/index.ts`.
- [x] **T4** Wire `src/routes/config-api.ts` (`PUT /api/agents-proxy`, `POST /api/agents-proxy/clean-native`), `src/ui/pages/agents.ts`, `src/ui/pages/layout.ts`, `bin/localrouter.js`, and `bin/agents-doctor.js`.
- [x] **T5** Add comprehensive unit & integration tests across `tests/agent-proxy-interception.test.mjs`, `tests/agent-hermes-pi-config.test.mjs`, and `tests/agent-harness.integration.test.mjs`.
- [x] **T6** Run full build, desktop bundle, test suite, OpSec gate, English-only check, and clean live `~/.codex/config.toml` + `~/.config/local-router/env.sh` (with backup + `codex doctor` read-back verification).

## 6. Verification

- `npm run build && npm run build:desktop-server`
- Targeted tests + full `npm test`
- `npm run opsec:check` & `node scripts/check-english-only.mjs`
- Live `codex --strict-config doctor` read-back verification after cleaning `~/.codex/config.toml`.
