# Task: Single-Owner Daemon Arbitration, Self-Healing Fallback Recovery, and Provider Fixes (v1.2.20)

- **Branch:** `feat/single-owner-daemon-and-self-healing-recovery`
- **Plan:** `.agents/plans/2026-12-27-16-single-owner-daemon-and-self-healing-recovery.md`
- **Status:** Ready for PR & release
- **Scope:**
  - `src/index.ts`: Added `server.on('error')` `EADDRINUSE` clean exit guard, bound `serverV6` (`::1`) strictly inside `server`'s listening callback, persisted active `proxy-state.json`, statically bundled specialized providers (`antigravity`, `cursor`, `github-copilot`, `modal-proxy`, `ollama`) for esbuild desktop builds, and wired single-probe fast-fail half-open circuit breaker execution in `executeFallbackRoute`.
  - `src/bridge-tunnel.ts`: Added `bridge-tunnel.pid` (`0600`) tracking and verified-command orphan `cloudflared` cleanup before spawning `named-token` connectors.
  - `bin/local-router.js` & `src-tauri/src/daemon.rs`: Shared atomic cross-process startup/handoff lock (`~/.config/local-router/daemon-<port>.lock`, stale-PID / 45s safe) so `com.localrouter.daemon` (`supervise --run`) defers cleanly during Desktop App restarts/upgrades; removed redundant `StartInterval` from `KeepAlive` LaunchAgent plist.
  - `src/usage-policy.ts`, `src/usage-policy-table.ts`, `src/health-registry.ts`: Implemented adaptive rolling-window subscription re-probing (`zai`: `15m → 20m → 30m`, capped at `30m`), Z.ai RPM burst code `1302` 60s burst hint, persisted `halfOpen` + `reprobeStreak` circuit breaker, and bounded escalating re-probes (quota/auth/402 cap `2h`, removed/404 free models cap `4h` for continual telemetry without auto-deletion).
  - `src/context-translator.ts`: Added in-situ DeepSeek thinking-mode `reasoning_content` HTTP 400 self-healing in `buildSelfHealedRetryBody()`.
  - Updated/added regression tests in `tests/health-persistence.test.mjs`, `tests/usage-policy.test.mjs`, `tests/context-translator.test.mjs`; bumped release version to `1.2.20`.
- **Verification:** `npm run build` (`tsc`), `npm run build:desktop-server` (`2.98 MB, v1.2.20`), `cargo test --lib daemon` (`4/4` passed, 0 warnings), and `63/63` Node regression tests passed.
