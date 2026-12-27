# Task: Fix Blank White Window on Desktop Startup, Update, and Restart (v1.2.21)

- **Branch:** `fix/desktop-startup-blank-window-v1221`
- **Plan:** `.agents/plans/2026-12-27-17-desktop-startup-blank-window-v1221.md`
- **Status:** Verified locally; opening PR #90
- **Scope:**
  - `src-tauri/src/daemon.rs` — 30s `spawn_and_wait()` readiness timeout, `is_matching_running()`, `wait_until_ready()`, and `DaemonStartupLock::acquire_or_wait()` to coordinate cleanly with LaunchAgent startup instead of spawning duplicates.
  - `src-tauri/src/window.rs` — non-blocking dark/light-adaptive loading splash (`about:blank`) using `initialization_script` + `on_page_load(PageLoadEvent::Finished)` (zero WKWebView race), `show_loading_splash()` navigating to `about:blank` to cleanly tear down stale `/config` timers, `show_and_recover()`, and automatic `navigate_when_ready()` transition into `http://127.0.0.1:11434/config` once `/api/version` answers `200`.
  - `src-tauri/src/lib.rs` — non-blocking `setup()` startup, splash + auto-reload on `restart_daemon`, and `window::show_and_recover()` on single-instance focus and macOS `RunEvent::Reopen`.
  - `src-tauri/src/tray.rs` — splash + auto-reload on `restart_daemon_and_refresh()` and offline `open_or_show_window()`.
  - `src-tauri/src/updater.rs` — branded `"Installing Local Router vX…"` splash during `run_install()` with automatic recovery back to `/config` if an update download fails.
  - Version bump to `1.2.21` across `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, and `.github/workflows/desktop-release.yml`.
- **Verification:**
  - `npm run build` — passed (`tsc` exit 0)
  - `npm run build:desktop-server` — passed (`local-router-server.cjs`, 2.98 MB, `v1.2.21`, `BAD_CTORS=0`)
  - `cargo test --manifest-path src-tauri/Cargo.toml` — 8/8 passed, 0 warnings
  - `node --test tests/tauri-dnd-config.test.mjs tests/desktop-bundle-smoke.test.mjs` — 4/4 passed
