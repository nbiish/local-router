# Fix Blank White Window on Desktop Startup, Update, and Restart (v1.2.21)

## Objective
Eliminate the blank white WebView hang when opening, updating, or restarting `/Applications/Local Router.app`:
1. **`src-tauri/src/daemon.rs`:**
   - Increase `spawn_and_wait()` readiness timeout from 6s (`24 × 250ms`) to 30s (`120 × 250ms`) so cold boots loading 20+ PQC vault secrets and provider catalogs complete cleanly.
   - Add `is_matching_running()`, `wait_until_ready(timeout: Duration)`, and `DaemonStartupLock::acquire_or_wait()` so the Desktop App waits cleanly when LaunchAgent `supervise` is mid-startup.
2. **`src-tauri/src/window.rs`:**
   - Support non-blocking startup: if the matching daemon is already serving on `127.0.0.1:11434`, open directly to `http://127.0.0.1:11434/config`; otherwise open immediately with a dark/light-adaptive `"Starting Local Router…"` boot splash (`about:blank`) backed by both `initialization_script` and `on_page_load(PageLoadEvent::Finished)` (zero WKWebView race), and transition automatically via `navigate_when_ready()` the millisecond `127.0.0.1:11434/api/version` responds `200`.
   - Allow `about:blank` as an internal boot splash in `on_navigation` while keeping `is_dashboard_url()` and `is_safe_external_url()` strictly locked down.
   - Add `show_loading_splash()` (navigating to `about:blank` to cleanly halt stale `/config` pollers) and `show_and_recover()`.
3. **`src-tauri/src/lib.rs`, `src-tauri/src/tray.rs`, and `src-tauri/src/updater.rs`:**
   - Run `daemon.ensure_started()` off the main UI thread on launch when the matching daemon is not already running, then auto-navigate the WebView and refresh the tray menu on readiness.
   - Wire `show_loading_splash()` + `navigate_when_ready()` into `restart_daemon`, `tray::restart_daemon_and_refresh`, offline `tray::open_or_show_window`, and `updater::run_install` (with fallback back to `/config` on download failure), plus `window::show_and_recover()` on single-instance focus and macOS Dock `RunEvent::Reopen`.
4. **Release `v1.2.21`**.

## Threat Model
We are preserving the WebView navigation boundary (`is_dashboard_url` restricted to `127.0.0.1:11434`/`localhost:11434`, `is_safe_external_url` restricted to `http`/`https`, zero `file://`/`javascript:`/`data:` external links). Permitting only exact `"about:blank"` for the internal loading splash introduces zero external navigation surface.

## Verification Plan
- `npm run build && npm run build:desktop-server`
- `cargo test --manifest-path src-tauri/Cargo.toml` (unit tests for `window` + `daemon`, including `is_boot_splash_url`)
- `node --test tests/tauri-dnd-config.test.mjs tests/desktop-bundle-smoke.test.mjs`
- Full GitHub Actions CI + `Desktop App Release` `v1.2.21` + live cold-launch test on macOS verifying the window transitions automatically into the live dashboard without closing/reopening.
