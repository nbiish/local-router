# Defer Host OAuth SQLite Probes Off Boot & Event Loop via Worker Thread (v1.2.24)

## Objective
Ensure `Local Router.app` binds `127.0.0.1:11434` and transitions into the live dashboard in ~2 seconds even on a brand-new unsigned macOS build where opening Cursor/Antigravity `state.vscdb` triggers macOS's *"Local Router would like to access data from other apps"* TCC prompt:
1. **`src/oauth-providers.ts`:**
   - Add a `node:worker_threads`-backed `readSqliteKeysAsync(dbPath, keys, timeoutMs)` helper so opening external app SQLite databases (`Cursor`/`Antigravity` `state.vscdb`) runs inside the same process (proper TCC attribution) on a dedicated OS thread without blocking the Node.js event loop.
   - Add `detectLocalAntigravitySessionAsync()`, `detectLocalCursorSessionAsync()`, `warmHostOAuthSessionsAsync()`, and `enableNonBlockingHostOAuthMode(enabled)` backed by a deduplicated in-memory cache so neither server boot nor `GET /config/providers` / `getOAuthState()` ever blocks the event loop on external app SQLite reads.
   - Preserve existing synchronous `detectLocalAntigravitySession()`, `detectLocalCursorSession()`, and `readSqliteKey()` exports unchanged for CLI helpers and unit tests.
2. **`src/index.ts`:**
   - Remove the 3 synchronous `detectLocalAntigravitySession()` / `detectLocalCursorSession()` calls from `loadPqcSecrets()` (which executed before `app.listen(PORT, bindHost)`).
   - Enable `enableNonBlockingHostOAuthMode(true)` when `shouldServe` is true and invoke `void warmHostOAuthSessionsAsync().catch(() => {})` inside the `app.listen()` callback right after `127.0.0.1:11434` is listening.
3. **`tests/oauth-nonblocking-boot.test.mjs`:**
   - Add regression tests verifying worker-thread SQLite hydration works end-to-end without blocking the event loop, `getOAuthState()` in non-blocking mode serves cached/persisted state without synchronous DB opens, and `loadPqcSecrets()` never runs synchronous host OAuth DB probes before `app.listen()`.
4. **Version bump**: `1.2.23` → `1.2.24`.

## Threat Model
The inline `worker_threads` SQLite reader receives only the validated local `dbPath` and explicit allowlisted key strings (`antigravityUnifiedStateSync.oauthToken`, `cursorAuth/*`), opens SQLite strictly `readOnly: true`, never writes or logs secret tokens, and terminates cleanly on completion or timeout. No credentials cross process boundaries or touch disk beyond the existing `0600` OAuth store persistence (which still enforces logout suppression via `isSessionSuppressed()`).

## Verification Plan
- `npm run build && npm run build:desktop-server`
- `node --test tests/oauth-nonblocking-boot.test.mjs tests/antigravity-auth-platform-detect.test.mjs tests/desktop-bundle-smoke.test.mjs tests/tauri-dnd-config.test.mjs`
- `cargo test --manifest-path src-tauri/Cargo.toml && cargo check --manifest-path src-tauri/Cargo.toml --all-targets`
- Full GitHub Actions CI + `Desktop App Release` `v1.2.24` + live cold-launch install verification on macOS proving sub-5s server readiness even on a brand-new build.
