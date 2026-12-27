//! Navigation policy for the desktop webview.
//!
//! The window shows the router's dashboard (127.0.0.1:11434). External links
//! (donate page, GitHub, docs) must open in the USER'S BROWSER — never navigate
//! the webview itself, which traps the app window on a website with no back
//! button (reported by the operator: the ♥ donate link stranded the app).

use crate::daemon::DaemonManager;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent, WebviewWindow, WebviewWindowBuilder},
    AppHandle, Manager, Url, WebviewUrl, Wry,
};

pub const DASHBOARD_URL: &str = "http://127.0.0.1:11434/config";

const DEFAULT_SPLASH_HEADING: &str = "Starting Local Router…";
const DEFAULT_SPLASH_DETAIL: &str =
    "Loading PQC vault keys, fallback chains, and local gateway on 127.0.0.1:11434.";

/// Minimal script injected into every new document so `about:blank` paints an
/// adaptive dark/light background before first frame (zero white flash) and
/// displays a spinner even before `on_page_load` fires. Never touches `/config`.
const BOOT_SPLASH_INIT_SCRIPT: &str = r#"(function(){
  if (window.location.href !== 'about:blank') return;
  try {
    var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var bg = dark ? '#0b1020' : '#f8fafc';
    var fg = dark ? '#e2e8f0' : '#0f172a';
    var paint = function() {
      if (document.documentElement) document.documentElement.style.background = bg;
      if (document.body && !document.body.dataset.lrSplash) {
        document.body.style.background = bg;
        document.body.style.color = fg;
        document.body.style.margin = '0';
      }
    };
    paint();
    document.addEventListener('DOMContentLoaded', paint, { once: true });
  } catch (_) {}
})();"#;

fn splash_store() -> &'static Mutex<(String, String)> {
    static STORE: OnceLock<Mutex<(String, String)>> = OnceLock::new();
    STORE.get_or_init(|| {
        Mutex::new((
            DEFAULT_SPLASH_HEADING.to_string(),
            DEFAULT_SPLASH_DETAIL.to_string(),
        ))
    })
}

fn set_splash_content(heading: &str, detail: &str) {
    if let Ok(mut guard) = splash_store().lock() {
        *guard = (heading.to_string(), detail.to_string());
    }
}

fn current_splash_content() -> (String, String) {
    splash_store()
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| {
            (
                DEFAULT_SPLASH_HEADING.to_string(),
                DEFAULT_SPLASH_DETAIL.to_string(),
            )
        })
}

/// True when the URL is the router's own dashboard surface.
pub fn is_dashboard_url(url: &Url) -> bool {
    let local_host = matches!(url.host_str(), Some("127.0.0.1") | Some("localhost"));
    local_host && url.port_or_known_default() == Some(11434)
}

/// True only for the internal blank boot splash URL used while waiting for
/// `127.0.0.1:11434` to finish booting or restarting.
pub fn is_boot_splash_url(url: &Url) -> bool {
    url.as_str() == "about:blank"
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

pub fn window_title(app: &AppHandle<Wry>) -> String {
    match app
        .try_state::<Arc<DaemonManager>>()
        .and_then(|d| d.stale_server_warning())
    {
        Some(warn) => format!("Local Router v{} — ⚠ {}", env!("CARGO_PKG_VERSION"), warn),
        None => format!("Local Router v{} — AI Model Gateway", env!("CARGO_PKG_VERSION")),
    }
}

/// Render a lightweight dark/light-adaptive boot or restart screen inside the
/// WebView so startup/restarts never present a blank white window.
pub fn render_loading_splash(window: &WebviewWindow<Wry>, heading: &str, detail: &str) {
    let heading_json = serde_json::to_string(heading).unwrap_or_else(|_| "\"Starting Local Router…\"".to_string());
    let detail_json = serde_json::to_string(detail).unwrap_or_else(|_| "\"Waiting for 127.0.0.1:11434…\"".to_string());
    let version = env!("CARGO_PKG_VERSION");
    let script = format!(
        r#"(function(){{
  var h = {heading};
  var d = {detail};
  var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  var bg = dark ? '#0b1020' : '#f8fafc';
  var fg = dark ? '#e2e8f0' : '#0f172a';
  var muted = dark ? '#94a3b8' : '#475569';
  var ring = dark ? 'rgba(99,102,241,0.22)' : 'rgba(79,70,229,0.18)';
  var accent = dark ? '#818cf8' : '#4f46e5';
  document.documentElement.style.background = bg;
  if (document.body) {{
    document.body.dataset.lrSplash = '1';
    document.body.style.cssText = 'margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:'+bg+';color:'+fg+';';
    document.body.innerHTML =
      '<div style="text-align:center;max-width:440px;padding:32px;">' +
        '<div style="width:40px;height:40px;margin:0 auto 20px;border:3px solid '+ring+';border-top-color:'+accent+';border-radius:50%;animation:lrSpin .85s linear infinite;"></div>' +
        '<div style="font-size:18px;font-weight:600;margin-bottom:8px;">' + h + '</div>' +
        '<div style="font-size:13px;line-height:1.5;color:'+muted+';">' + d + '</div>' +
        '<div style="font-size:11px;margin-top:18px;color:'+muted+';opacity:.75;">Local Router v{version} &middot; 127.0.0.1:11434</div>' +
      '</div>' +
      '<style>@keyframes lrSpin{{to{{transform:rotate(360deg);}}}}</style>';
  }}
}})();"#,
        heading = heading_json,
        detail = detail_json,
        version = version
    );
    let _ = window.eval(&script);
}

/// Show the loading splash in the main window (if present) on the main thread.
/// Navigates the webview to `about:blank` when leaving `/config` so stale
/// background dashboard pollers stop cleanly and the follow-up navigation back
/// to `/config` is always a fresh document load.
pub fn show_loading_splash(app: &AppHandle<Wry>, heading: &str, detail: &str) {
    set_splash_content(heading, detail);
    let app_c = app.clone();
    let h = heading.to_string();
    let d = detail.to_string();
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = app_c.get_webview_window("main") {
            let _ = window.set_title(&window_title(&app_c));
            render_loading_splash(&window, &h, &d);
            let on_blank = window
                .url()
                .map(|u| is_boot_splash_url(&u))
                .unwrap_or(false);
            if !on_blank {
                if let Ok(blank) = "about:blank".parse::<Url>() {
                    let _ = window.navigate(blank);
                }
            }
        }
    });
}

/// Show and focus the main window, recovering automatically if it was left on
/// the boot splash while the local server came online (used by single-instance
/// activation and macOS Dock reopen).
pub fn show_and_recover(app: &AppHandle<Wry>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
        let on_blank = window
            .url()
            .map(|u| is_boot_splash_url(&u))
            .unwrap_or(false);
        if on_blank {
            if let Some(d) = app.try_state::<Arc<DaemonManager>>() {
                let daemon = d.inner().clone();
                if daemon.is_running() {
                    if let Ok(dash) = DASHBOARD_URL.parse::<Url>() {
                        let _ = window.navigate(dash);
                    }
                } else {
                    let app_c = app.clone();
                    std::thread::spawn(move || {
                        daemon.ensure_started();
                        navigate_when_ready(&app_c, &daemon, DASHBOARD_URL);
                    });
                }
            }
        }
    }
}

/// Wait for the local server on 127.0.0.1:11434 to answer `/api/version`, then
/// refresh the window title, tray menu, and navigate the WebView automatically.
pub fn navigate_when_ready(app: &AppHandle<Wry>, daemon: &Arc<DaemonManager>, target_url: &str) {
    let ready = daemon.wait_until_ready(Duration::from_secs(45));
    crate::tray::refresh_menu(app);
    let app_c = app.clone();
    let target = target_url.to_string();
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = app_c.get_webview_window("main") {
            let _ = window.set_title(&window_title(&app_c));
            if ready {
                if let Ok(parsed) = target.parse::<Url>() {
                    let _ = window.navigate(parsed);
                }
            } else {
                let heading = "Local Router server is taking longer than expected";
                let detail = "Port 127.0.0.1:11434 has not answered yet. Use the tray menu → Restart Server to retry.";
                set_splash_content(heading, detail);
                render_loading_splash(&window, heading, detail);
            }
        }
    });
}

/// Build the single main window with the navigation guard attached.
/// When `initial_ready` is false, opens immediately onto a branded loading splash
/// so WKWebView/WebView2 never caches a blank `ECONNREFUSED` error screen.
pub fn build_main_window(app: &AppHandle<Wry>, initial_ready: bool) -> tauri::Result<()> {
    let initial_url: Url = if initial_ready {
        DASHBOARD_URL.parse().expect("static url")
    } else {
        set_splash_content(DEFAULT_SPLASH_HEADING, DEFAULT_SPLASH_DETAIL);
        "about:blank".parse().expect("static url")
    };
    let title = window_title(app);
    let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(initial_url))
        .title(&title)
        .inner_size(1200.0, 820.0)
        .min_inner_size(900.0, 600.0)
        .center()
        .resizable(true)
        .visible(true)
        .disable_drag_drop_handler()
        .initialization_script(BOOT_SPLASH_INIT_SCRIPT)
        .on_page_load(|window, payload| {
            if matches!(payload.event(), PageLoadEvent::Finished)
                && is_boot_splash_url(payload.url())
            {
                let (heading, detail) = current_splash_content();
                render_loading_splash(&window, &heading, &detail);
            }
        })
        .on_navigation(|url| {
            if is_dashboard_url(url) || is_boot_splash_url(url) {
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
    if !initial_ready {
        let (heading, detail) = current_splash_content();
        render_loading_splash(&window, &heading, &detail);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{is_boot_splash_url, is_dashboard_url, is_safe_external_url};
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
    fn boot_splash_allows_only_about_blank() {
        assert!(is_boot_splash_url(&u("about:blank")));
        assert!(!is_boot_splash_url(&u("about:srcdoc")));
        assert!(!is_boot_splash_url(&u("data:text/html,hi")));
        assert!(!is_boot_splash_url(&u("https://local-router.com")));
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
