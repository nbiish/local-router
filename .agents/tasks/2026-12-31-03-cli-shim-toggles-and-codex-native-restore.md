# Task: Per-CLI Agent Shim Toggles, Specialized Configurations & Clean Native Codex Restore

- **Date (UTC):** `2026-12-31-03`
- **Branch:** `feat/cli-shim-toggles-and-codex-native-restore`
- **Worktree:** `../local-router-wt-cli-shim-toggles`
- **Plan:** `.agents/plans/2026-12-31-03-cli-shim-toggles-and-codex-native-restore.md`
- **Status:** `done`

## Summary of Changes

1. **Reversible Native-Config Snapshot Store (`src/agent-native-snapshots.ts`):**
   - Added atomic `0600` non-secret snapshot storage at `~/.config/local-router/harness-native-snapshots.json` (and isolated dir fallback for unit tests) recording prior native routing fields before Local Router overrides them, enabling lossless ON/OFF restoration without ever persisting API keys or tokens.
2. **Codex CLI Specialized Config & Clean Native Restore (`src/agent-codex-config.ts`, `bin/lib/codex-runner.js`):**
   - Switched managed `[model_providers.local-router]` and `codex-runner.js` `-c` overrides from `env_key = "OPENAI_API_KEY"` to `requires_openai_auth = false` (verified against `codex-cli 0.180.0 --strict-config doctor` with `OPENAI_API_KEY` unset).
   - Added `codex.routingMode: 'profile' | 'global'` (`profile` default keeps top-level `~/.codex/config.toml` native so Orca & ChatGPT/Codex OAuth work side-by-side; `global` sets managed top-level `model_provider = "local-router"` + `model` after snapshotting native settings).
   - Turning Codex OFF (or calling `POST /api/agents-proxy/clean-native`) removes the managed block & profile AND surgically cleans top-level `model_provider = "ollama"|"local-router"`, `model = "local-router/..."`, and placeholder `OPENAI_API_KEY` under `[shell_environment_policy.set]` (dropping the table header only when empty), restoring any snapshotted native values.
   - Updated `bin/lib/codex-runner.js` and `src/agent-harness-status.ts` to skip legacy `~/.local/bin/codex` wrapper scripts (`CODEX_WRAPPER_GUARD` / `enforces local-router/`) and pass through `login`/`logout`/`--version`/`--help`/`completion`/`update` and explicit `--profile`/`-p`/`--oss` invocations unmodified.
3. **Claude Code, Hermes Agent & pi CLI Specialized Reversible Configs:**
   - Added `src/agent-claude-config.ts` (`claudeCode.routingMode: 'shim' | 'settings'`) to manage optional `~/.claude/settings.json` loopback `env` entries and clean stale loopback/placeholder `ANTHROPIC_*` entries on toggle OFF without touching hooks, permissions, model, or real API keys.
   - Upgraded `src/agent-hermes-config.ts` (`hermes.setDefaultModel`) to snapshot/restore native `model:` blocks for root `config.yaml` and `context-*` / `consolidate-*` profiles and clean dangling `provider: local-router` / loopback `base_url` / placeholder `api_key` overrides on disable.
   - Upgraded `src/agent-pi-config.ts` (`pi.setDefaultModel`) to snapshot/restore `defaultProvider`/`defaultModel` in `~/.pi/agent/settings.json` and clean stale `local-router` / `ollama`+`local-router/*` overrides on disable.
4. **API, UI, CLI, Setup & Boot Reconciliation:**
   - Added `POST /api/agents-proxy/clean-native` and validated new specialized config fields on `PUT /api/agents-proxy` in `src/routes/config-api.ts`.
   - Updated `/config/agents` (`src/ui/pages/agents.ts`, `src/ui/pages/layout.ts`) with routing-scope controls per CLI tool, one-click `"Clean for Native ..."` buttons in unmanaged-override banners (rendered safely via DOM APIs), and `"Disable All Shims (Native)"`.
   - Updated `bin/localrouter.js` (`agents status|enable|disable|clean` with `--mode` and `--set-default`), `bin/agents-doctor.js`, `scripts/setup-platform.mjs` (harness-aware `env.sh` sync), and boot `env.sh` self-healing in `src/index.ts`.

## Verification

- `npm run build && npm run build:desktop-server`: PASS (0 TS errors; `local-router-server.cjs` 3.21 MB).
- Targeted tests (`tests/agent-proxy-interception.test.mjs`, `tests/agent-hermes-pi-config.test.mjs`, `tests/agent-shims.test.mjs`, `tests/agent-harness.integration.test.mjs`, `tests/ui-page-scripts-parse.test.mjs`, `tests/desktop-bundle-smoke.test.mjs`, `tests/openai-oauth-and-wire.test.mjs`, `tests/opsec-ci.test.mjs`): 70/70 PASS.
- `npm run opsec:check`: PASS (0 active findings across 21 rules).
- `node scripts/check-english-only.mjs`: OK.
- Live host remediation: backed up `~/.codex/config.toml` and `~/.config/local-router/env.sh` to `~/.config/local-router/backups/`, ran `syncCodexHarnessConfig({ enabled: false })` + `syncSystemAgentEnv({ claudeEnabled: true, codexEnabled: false })`, verified surgical diff by read-back, and verified `codex --strict-config doctor --summary` reports `auth is configured` and `active provider endpoints are reachable over HTTP` with `OPENAI_API_KEY` / `OPENAI_BASE_URL` unset.
