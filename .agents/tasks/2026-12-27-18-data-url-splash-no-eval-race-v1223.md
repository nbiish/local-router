# Task: Replace `about:blank` + `eval()` Splash With Race-Free `data:text/html` Splash (v1.2.23)

- **Branch:** `fix/desktop-splash-auto-navigate-v1223`
- **Plan:** `.agents/plans/2026-12-27-18-data-url-splash-no-eval-race-v1223.md`
- **Status:** Verified live on macOS 27.3.1; opening PR #92
- **Scope:** `src-tauri/src/window.rs`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `.github/workflows/desktop-release.yml`.
- **Verification:**
  - Live 3s delayed cold-boot test on macOS 27.3.1: `[nav] boot splash rendered cleanly` → `[nav] dashboard page loaded: http://127.0.0.1:11434/config/providers` → `[nav] dashboard committed on attempt 1` (zero panic, zero `pending_scripts` overwrite).
  - `cargo test --manifest-path src-tauri/Cargo.toml` — 8/8 passed (including `boot_splash_allows_only_active_rust_generated_data_url`).
