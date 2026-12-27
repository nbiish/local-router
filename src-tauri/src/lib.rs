mod daemon;
mod tray;
mod updater;
mod window;

use daemon::DaemonManager;
use std::sync::Arc;
use tauri::Manager;

#[tauri::command]
fn restart_daemon(app: tauri::AppHandle) {
    let daemon = app.state::<Arc<DaemonManager>>().inner().clone();
    window::show_loading_splash(
        &app,
        "Restarting Local Router…",
        "Restarting the local gateway and reloading your dashboard automatically.",
    );
    std::thread::spawn(move || {
        daemon.restart();
        window::navigate_when_ready(&app, &daemon, window::DASHBOARD_URL);
    });
}

pub fn run() {
    let daemon = Arc::new(DaemonManager::new(11434));
    let daemon_for_setup = Arc::clone(&daemon);
    let daemon_for_exit = Arc::clone(&daemon);

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            window::show_and_recover(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Arc::clone(&daemon))
        .manage(updater::default_state())
        .setup(move |app| {
            // 1. Register bundled server resources
            if let Ok(res_dir) = app.path().resource_dir() {
                daemon_for_setup.set_resource_dir(res_dir);
            }
            let already_ready = daemon_for_setup.is_matching_running();

            // 2. Setup native corner system tray icon (the single tray; no
            //    config-level trayIcon block)
            tray::setup_tray(app.handle())?;

            // 3. Probe the update endpoint in the background so the tray can
            //    surface a newer remote release without blocking launch.
            updater::background_check(app.handle());

            // 4. Build the main window immediately. If the matching daemon is
            //    already live, open directly on /config; otherwise display the
            //    loading splash and transition automatically once 11434 is up
            //    so cold starts / updates never hang on a blank white screen.
            window::build_main_window(app.handle(), already_ready)?;

            // 5. Show and focus main application window
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }

            // 6. Start or upgrade the daemon off the UI thread and navigate once ready.
            if !already_ready {
                let app_handle = app.handle().clone();
                let d = Arc::clone(&daemon_for_setup);
                std::thread::spawn(move || {
                    d.ensure_started();
                    window::navigate_when_ready(&app_handle, &d, window::DASHBOARD_URL);
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            updater::check_updates,
            updater::update_status,
            updater::install_update,
            restart_daemon
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Closing the window minimizes to corner tray so background routing continues
                let _ = window.hide();
                api.prevent_close();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Local Router desktop application");

    app.run(move |app_handle, event| {
        match event {
            // Quit paths (tray Quit item, Cmd+Q, logout) all land here. Only the
            // daemon this app started is stopped; an externally started daemon
            // keeps running.
            tauri::RunEvent::Exit => {
                daemon_for_exit.stop();
            }
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => {
                window::show_and_recover(app_handle);
            }
            _ => {}
        }
    });
}
