# Task: Defer Host OAuth SQLite Probes Off Boot & Event Loop via Worker Thread (v1.2.24)

- **Branch:** `feat/async-oauth-probe-fast-boot-v1224`
- **Plan:** `.agents/plans/2026-12-27-19-async-oauth-probe-fast-boot-v1224.md`
- **Status:** Verified locally; opening PR #93
- **Scope:**
  - `src/oauth-providers.ts` — `node:worker_threads`-backed `readSqliteKeysAsync()` (`execArgv: []`, read-only SQLite, bounded timeout, clean worker termination), `detectLocalAntigravitySessionAsync()`, `detectLocalCursorSessionAsync()`, deduplicated `warmHostOAuthSessionsAsync()`, and `enableNonBlockingHostOAuthMode()` cache so neither boot nor `GET /config/providers` / `getOAuthState()` ever blocks the main Node.js event loop on external-app SQLite opens or macOS App Data TCC prompts.
  - `src/index.ts` — removed the 3 synchronous host OAuth probes from `loadPqcSecrets()` (before `app.listen()`), enabled `enableNonBlockingHostOAuthMode(true)` when `shouldServe` is true, and invoked `void warmHostOAuthSessionsAsync({ log: true }).catch(() => {})` inside `app.listen()` after `127.0.0.1:11434` is serving.
  - `tests/oauth-nonblocking-boot.test.mjs` — regression tests for pre-listen boot hygiene and isolated worker-thread SQLite hydration.
  - Version bump `1.2.23` → `1.2.24` across `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, and `.github/workflows/desktop-release.yml`.
- **Verification:**
  - `npm run build && npm run build:desktop-server` — passed (`local-router-server.cjs` 2.99 MB, v1.2.24, + 3 bundled PQC helpers)
  - `node --test tests/oauth-nonblocking-boot.test.mjs tests/desktop-bundle-smoke.test.mjs tests/tauri-dnd-config.test.mjs` — 6/6 passed
  - `cargo test --manifest-path src-tauri/Cargo.toml && cargo check --manifest-path src-tauri/Cargo.toml --all-targets` — 8/8 passed, 0 warnings
