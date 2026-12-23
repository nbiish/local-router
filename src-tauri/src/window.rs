//! Navigation policy for the desktop webview.
//!
//! The window shows the router's dashboard (127.0.0.1:11434). External links
//! (donate page, GitHub, docs) must open in the USER'S BROWSER — never navigate
//! the webview itself, which traps the app window on a website with no back
//! button (reported by the operator: the ♥ donate link stranded the app).

use crate::daemon::DaemonManager;
use std::sync::Arc;
use tauri::{
    webview::{NewWindowResponse, WebviewWindowBuilder},
    AppHandle, Manager, Url, WebviewUrl, Wry,
};

/// True when the URL is the router's own dashboard surface.
pub fn is_dashboard_url(url: &Url) -> bool {
    let local_host = matches!(url.host_str(), Some("127.0.0.1") | Some("localhost"));
    local_host && url.port_or_known_default() == Some(11434)
}

/// Only hand http(s) URLs to the OS browser — never file://, javascript:, or
/// arbitrary custom URI schemes.
pub fn is_safe_external_url(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
}

fn open_external_url(url: &Url) {
    if !is_safe_external_url(url) {
        eprintln!("[nav] refused non-http(s) external link scheme: {}", url.scheme());
        return;
    }
    println!("[nav] external link opened in system browser: {}", url);
    if let Err(err) = open::that(url.as_str()) {
        eprintln!("[nav] failed to open external link {}: {}", url, err);
    }
}

/// Build the single main window with the navigation guard attached.
pub fn build_main_window(app: &AppHandle<Wry>) -> tauri::Result<()> {
    let dashboard: Url = "http://127.0.0.1:11434/config".parse().expect("static url");
    let title = match app
        .try_state::<Arc<DaemonManager>>()
        .and_then(|d| d.stale_server_warning())
    {
        Some(warn) => format!("Local Router v{} — ⚠ {}", env!("CARGO_PKG_VERSION"), warn),
        None => format!("Local Router v{} — AI Model Gateway", env!("CARGO_PKG_VERSION")),
    };
    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(dashboard))
        .title(&title)
        .inner_size(1200.0, 820.0)
        .min_inner_size(900.0, 600.0)
        .center()
        .resizable(true)
        .visible(true)
        .disable_drag_drop_handler()
        .on_navigation(|url| {
            if is_dashboard_url(url) {
                true
            } else {
                // External destination: hand it to the OS browser and keep the
                // app window on the dashboard.
                open_external_url(url);
                false
            }
        })
        .on_new_window(|url, _features| {
            // target="_blank" and window.open() do NOT fire on_navigation in
            // Tauri v2 / wry — route them to the OS browser instead of dropping
            // clicks silently or spawning an unmanaged second webview.
            open_external_url(&url);
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{is_dashboard_url, is_safe_external_url};
    use tauri::Url;

    fn u(s: &str) -> Url {
        s.parse().unwrap()
    }

    #[test]
    fn dashboard_urls_pass() {
        assert!(is_dashboard_url(&u("http://127.0.0.1:11434/config")));
        assert!(is_dashboard_url(&u("http://127.0.0.1:11434/config/providers")));
        assert!(is_dashboard_url(&u("http://localhost:11434/")));
    }

    #[test]
    fn external_urls_are_handed_to_the_browser() {
        assert!(!is_dashboard_url(&u("https://local-router.com/donate")));
        assert!(!is_dashboard_url(&u("https://local-router.com/dashboard")));
        assert!(!is_dashboard_url(&u("https://github.com/nbiish/local-router")));
        assert!(!is_dashboard_url(&u("http://127.0.0.1:9999/")));
        assert!(!is_dashboard_url(&u("http://127.0.0.1.evil.example:11434/")));
    }

    #[test]
    fn only_http_and_https_schemes_open_externally() {
        assert!(is_safe_external_url(&u("https://local-router.com/dashboard")));
        assert!(is_safe_external_url(&u("http://127.0.0.1:11434/api/logs")));
        assert!(!is_safe_external_url(&u("file:///etc/passwd")));
        assert!(!is_safe_external_url(&u("javascript:alert(1)")));
        assert!(!is_safe_external_url(&u("data:text/html,hi")));
    }
}
