# Replace `about:blank` + `eval()` Splash With Race-Free `data:text/html` Splash (v1.2.23)

## Objective
Fix two macOS `WKWebView` / `wry 0.55.1` bugs reproduced live during cold startup of `v1.2.22`:
1. **`wry` `pending_scripts` overwriting `/config/providers`:** On macOS `WKWebView`, `WebviewUrl::External("about:blank")` never commits a navigation, leaving `window.eval(render_loading_splash)` queued in `wry`'s `pending_scripts`. When `navigate_when_ready()` later navigates to `http://127.0.0.1:11434/config`, `did_commit_navigation` flushes `pending_scripts` directly on top of the freshly loaded `/config/providers` document — permanently replacing the live dashboard with the `"Starting Local Router…"` spinner.
2. **`wry` `url_from_webview` panic when `WKWebView.URL` is nil:** `window.url()` calls `webview.URL().unwrap()` in `wry-0.55.1/src/wkwebview/mod.rs:1349`, panicking the main thread if invoked before an HTTP/data URL commits.

## Changes
- **`src-tauri/Cargo.toml` & `src-tauri/Cargo.lock`**: Enable Tauri v2's `webview-data-url` feature (`data-url v0.3.2`).
- **`src-tauri/src/window.rs`**:
  - Replace `about:blank` + `eval()` splash with `build_splash_url(heading, detail)` returning an HTML-escaped, RFC 3986 percent-encoded static `data:text/html;charset=utf-8,...` URL rendered natively by WKWebView / WebView2 / WebKit2GTK with zero JS execution and zero `pending_scripts`.
  - Lock `is_boot_splash_url()` strictly to the exact Rust-generated string stored in `active_splash_url_store()` (arbitrary `data:`, `about:`, `file:`, `javascript:` URLs remain rejected).
  - Replace all `window.url()` calls with `ON_DASHBOARD: AtomicBool` updated in `on_page_load` (zero `wry` nil-URL panic).
  - Retry `window.navigate()` up to 3 times in `navigate_when_ready()` if `ON_DASHBOARD` has not yet committed after 1.2s.
- **Version bump**: `1.2.22` → `1.2.23`.

## Threat Model
Enabling `webview-data-url` could otherwise permit arbitrary `data:` navigation if `on_navigation` were permissive. We fail closed by comparing `url.as_str()` byte-for-byte against the single Rust-generated `active_splash_url_store()` value (HTML-escaped inputs, zero script tags) while keeping `is_safe_external_url()` restricted strictly to `http`/`https`.

## Verification Plan
- Live 3-second delayed cold-boot test verifying `[nav] boot splash rendered cleanly` followed by `[nav] dashboard page loaded: http://127.0.0.1:11434/config/providers` and `[nav] dashboard committed on attempt 1`.
- `npm run build && npm run build:desktop-server`
- `cargo test --manifest-path src-tauri/Cargo.toml && cargo check --manifest-path src-tauri/Cargo.toml --all-targets`
- `node --test tests/tauri-dnd-config.test.mjs tests/desktop-bundle-smoke.test.mjs`
- Full GitHub Actions CI + `Desktop App Release` `v1.2.23` + live cold-launch install verification on macOS.
