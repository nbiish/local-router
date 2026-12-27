# Task: Verified Port-Owner Fallback Termination for Stale/Orphaned Local Router Servers (v1.2.25)

- **Branch:** `fix/stop-verified-port-owner-fallback-v1225`
- **Plan:** `.agents/plans/2026-12-27-19-stop-verified-port-owner-v1225.md`
- **Status:** Verified locally; opening PR #94
- **Scope:** `src-tauri/src/daemon.rs`, `bin/local-router.js`, `tests/stop-verified-port-owner.test.mjs`, version bump to `1.2.25`.

## Changes Implemented
1. **`src-tauri/src/daemon.rs`:**
   - Added fail-closed `stop_via_verified_port_owner()` (triple verification: HTTP `/api/health` confirms Local Router, dual-stack `netstat -ano` + `Get-NetTCPConnection` / `lsof` exact-port match via `rsplit_once(':')`, and OS command-line allowlist via `command_line_is_local_router_server()`).
   - Hardened `stop_via_state_file()` to also verify the PID's OS command line before terminating so recycled PIDs in a stale `proxy-state.json` cannot touch unrelated processes.
   - Wired `stop_via_verified_port_owner()` into both `StaleLocalRouter` upgrade and `restart()`.
   - Added 4 Rust unit tests (`netstat_parser_matches_exact_ipv4_and_ipv6_ports_only`, `lsof_parser_extracts_unique_valid_pids`, `local_router_server_cmdline_allowlist_accepts_servers`, `local_router_server_cmdline_allowlist_rejects_foreign_and_gui`).
2. **`bin/local-router.js`:**
   - Extended `probeServer()` to recognize `/api/health` (`app === 'local-router'`).
   - Fixed Windows `findPidsOnPort()` to run `netstat -ano` (no IPv4-only `-p tcp` filter, exact port match after last `:`) with PowerShell `Get-NetTCPConnection` fallback and `windowsHide: true`.
   - Fixed Windows PowerShell CIM filter quoting in `processCommandForPid()` / `parentPidForPid()` (`'ProcessId=...'` single quotes + integer validation + `windowsHide: true`).
   - Added `commandLineLooksLikeLocalRouterServer()` and `findVerifiedLocalRouterPidsOnPort()` and verified both `localState.pid` and port-owner fallback PIDs in `cmdStop()`.
3. **`tests/stop-verified-port-owner.test.mjs`:**
   - Verified dual-stack `netstat -ano` + verified port-owner filtering and reproduced the stale-PID `proxy-state.json` orphan bug live against a running Local Router server.
4. **Release Bump (`1.2.24` → `1.2.25`):**
   - `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `.github/workflows/desktop-release.yml`.

## Local Verification
- `npm run build && npm run build:desktop-server` — passed (`local-router-server.cjs` 2.99 MB, v1.2.25 + 3 bundled PQC helpers).
- `node --test tests/stop-verified-port-owner.test.mjs tests/oauth-nonblocking-boot.test.mjs tests/desktop-bundle-smoke.test.mjs tests/tauri-dnd-config.test.mjs` — 8/8 passed.
- `cargo test --manifest-path src-tauri/Cargo.toml && cargo check --manifest-path src-tauri/Cargo.toml --all-targets` — 12/12 Rust tests passed, 0 warnings.
