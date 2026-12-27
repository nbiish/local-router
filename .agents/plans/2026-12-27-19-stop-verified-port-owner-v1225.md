# Verified Port-Owner Fallback Termination for Stale/Orphaned Local Router Servers (v1.2.25)

## Objective
Ensure neither `Local Router` desktop upgrades/restarts (`src-tauri/src/daemon.rs`) nor `local-router stop` (`bin/local-router.js`) can ever leave an orphaned Local Router server holding port `11434` when `proxy-state.json` is missing or points to a stale PID:
1. **`src-tauri/src/daemon.rs`:**
   - Add `stop_via_verified_port_owner()` (fail-closed, cross-platform):
     - Gate 1: Re-verify via HTTP (`probe_running_server()`) that `127.0.0.1:<port>` is actually Local Router (`MatchingLocalRouter` or `StaleLocalRouter`, never `ForeignServer`).
     - Gate 2: Discover actual TCP `LISTEN` PIDs bound to exact port `<port>` (`netstat -ano` on Windows covering IPv4 + IPv6; `lsof -nP -iTCP:<port> -sTCP:LISTEN -Fp` with `ss` fallback on Unix), matching exact port after the final `:` (`rsplit_once(':')`) so `:11434` never matches `:211434`.
     - Gate 3: Inspect each candidate PID's OS command line (`Get-CimInstance Win32_Process` on Windows with `no_window`, `ps -p <pid> -o args=` on Unix) and terminate ONLY PIDs verified by `command_line_is_local_router_server()`.
   - Wire `stop_via_verified_port_owner()` into both `StaleLocalRouter` upgrade and `restart()` whenever port `<port>` remains live after `stop_via_state_file()` / `stop_via_cli()`.
   - Add Rust unit tests for `parse_netstat_listening_pids()`, `parse_lsof_pids()`, and `command_line_is_local_router_server()`.
2. **`bin/local-router.js`:**
   - Fix `findPidsOnPort(port)` on Windows to run `netstat -ano` without `-p tcp` (catching both IPv4 and IPv6 `[::1]:11434` listeners), match the exact port after the final `:`, and fall back to PowerShell `Get-NetTCPConnection -LocalPort <port> -State Listen` when `netstat` returns empty.
   - Add `commandLineLooksLikeLocalRouterServer()` and filter `findPidsOnPort()` PIDs in `cmdStop()` through it before `killProcessTree()` so `local-router stop` never kills an unrelated process on `:11434`.
   - Extend `probeServer()` to recognize `/api/health` (`app === 'local-router'`) in addition to `/api/provider-configs`.
3. **Add `tests/stop-verified-port-owner.test.mjs` and ship `v1.2.25`**, then sync Windows `D:\Workspace\local-router` + User `PATH` + install `v1.2.25` on both Mac and Windows.

## Threat Model
Terminating an OS process by port carries the risk of killing an unrelated server (e.g., native Ollama or a user dev server) if port ownership is misidentified. We fail closed via triple verification: HTTP health identity check (`app === "local-router"`), exact port match (`rsplit_once(':')`), and OS process command-line allowlist (`local-router-server.cjs`, `local-router/build/index.js`, `local-router/src/index.ts`, or `bin/local-router.js` — explicitly excluding `ollama`, `cloudflared`, and GUI binaries).

## Verification Plan
- `npm run build && npm run build:desktop-server`
- `cargo test --manifest-path src-tauri/Cargo.toml && cargo check --manifest-path src-tauri/Cargo.toml --all-targets`
- `node --test tests/stop-verified-port-owner.test.mjs tests/desktop-bundle-smoke.test.mjs tests/tauri-dnd-config.test.mjs`
- Full GitHub Actions CI + `Desktop App Release` `v1.2.25` + live install & verification on both macOS and Windows/WSL.
