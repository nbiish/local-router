# Bundle pqc-secrets Inside Desktop App & Bound CLI Stop/Export Timeouts (v1.2.22)

## Objective
Eliminate the 120-second cold-start and quit/restart kernel hangs discovered during live `v1.2.21` cold-launch verification on macOS:
1. **Bundle `pqc-secrets` inside the Desktop App resources (`scripts/bundle-desktop-server.mjs`, `src-tauri/tauri.conf.json`, `src/pqc-bin-path.ts`):**
   - Copy `bin/pqc-secrets`, `bin/pqc-secrets.cmd`, and `bin/pqc-secrets.darwin-arm64` into `src-tauri/resources/server/bin/` during `npm run build:desktop-server` with `0o755` permissions on POSIX and fail-closed verification.
   - Ship them inside Tauri's `bundle.resources` (`server/bin/*`) so `/Applications/Local Router.app` unlocks `vault.pqc` directly from its own internal-SSD app bundle (~1s) instead of following a `~/.local/bin/pqc-secrets` symlink onto an external removable volume (where macOS TCC blocks `__open()` in the kernel indefinitely on every updated `.app` build).
   - Ensure `getPqcBinPath()` self-heals `0o755` permissions on bundled `server/bin/pqc-secrets*` helpers on POSIX if an unpacker ever clears execute bits.
2. **Bound PQC CLI export timeout & close stdin (`src/index.ts`):**
   - Reduce startup `execPqcBin(['export'])` timeout in `readEntriesFromStoreDir()` from `120000ms` (2 minutes) to `15000ms` (15 seconds).
   - Pass `stdio: ['ignore', 'pipe', 'pipe']` when `options.input === undefined` so external PQC helpers never stall waiting on stdin.
3. **Eliminate unbounded `stop_via_cli()` hang on quit/restart (`src-tauri/src/daemon.rs`):**
   - In `DaemonManager::stop()`: skip `stop_via_cli()` when `kill_owned_child()` already stopped the owned bundled server and `!self.is_running()`.
   - In `StaleLocalRouter` upgrade and `restart()`: stop via `~/.config/local-router/proxy-state.json` (`stop_via_state_file()`) FIRST and wait up to 2s; invoke `stop_via_cli()` only if port `11434` is still responding.
   - Enforce a hard 5-second timeout (`Stdio::null()` + `try_wait()` poll + `kill()`) inside `stop_via_cli()` so an external CLI symlink blocked by macOS TCC or WSL can never freeze app exit or restart.
4. **Add regression test in `tests/desktop-bundle-smoke.test.mjs` and ship `v1.2.22`.**

## Threat Model
We are packaging the repo's existing canonical `bin/pqc-secrets` dispatcher and `bin/pqc-secrets.darwin-arm64` Rust binary inside the signed Tauri updater bundle alongside `local-router-server.cjs`. No secrets or private keys are packaged; runtime decryption still reads only the user's local `~/.config/pqc-secrets` store and OS keychain/session holder in memory, with zero plaintext written to disk. Reducing the startup CLI timeout and bounding `stop_via_cli()` fails closed cleanly without hanging the gateway or silently downgrading encryption.

## Verification Plan
- `npm run build && npm run build:desktop-server`
- `cargo test --manifest-path src-tauri/Cargo.toml && cargo check --manifest-path src-tauri/Cargo.toml --all-targets`
- `node --test tests/desktop-bundle-smoke.test.mjs tests/tauri-dnd-config.test.mjs tests/pqc-bin-path.test.mjs`
- Full GitHub Actions CI + `Desktop App Release` `v1.2.22` + live cold-launch test on macOS verifying `/Applications/Local Router.app` binds `127.0.0.1:11434` (`appVersion: "1.2.22"`) in <10s with all 22 PQC keys loaded, single managed `cloudflared` bridge active, and live `fallback-models` SSE returning `200`.
