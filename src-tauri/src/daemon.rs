use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const EXPECTED_APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// How the router daemon's server is reached from the desktop app.
enum ServerLauncher {
    /// Self-contained CommonJS bundle packaged inside Tauri's signed resource_dir.
    /// Identical across Windows, macOS (arm64/x64), and Linux so every desktop
    /// update ships the exact matching UI and API server.
    Bundled(PathBuf),
    /// Repo checkout root (a directory whose package.json names "local-router"
    /// and that has build/index.js). Found by walking up from the executable,
    /// so it works no matter the cwd (Finder launches get "/").
    Repo(PathBuf),
    /// The `local-router` shim installed on PATH by `npm run setup`
    /// (~/.local/bin on Unix, the User PATH on Windows).
    PathShim,
}

#[derive(Debug, PartialEq, Eq)]
enum RunningServerKind {
    Offline,
    MatchingLocalRouter,
    StaleLocalRouter(Option<String>),
    ForeignServer,
}

pub struct DaemonManager {
    child: Mutex<Option<Child>>,
    resource_dir: Mutex<Option<PathBuf>>,
    stale_warning: Mutex<Option<String>>,
    port: u16,
}

/// Cross-process startup/handoff lock (`~/.config/local-router/daemon-<port>.lock`)
/// shared with `bin/local-router.js` (`supervise --run` / `ensure`). While held
/// by the Desktop App during an upgrade or restart, the LaunchAgent supervisor
/// defers cleanly instead of racing to spawn a competing server instance.
struct DaemonStartupLock {
    path: PathBuf,
}

impl DaemonStartupLock {
    fn acquire_once(port: u16) -> Option<Self> {
        let home = user_home_dir()?;
        let cfg_dir = home.join(".config").join("local-router");
        let _ = std::fs::create_dir_all(&cfg_dir);
        let lock_path = cfg_dir.join(format!("daemon-{}.lock", port));

        for _ in 0..2 {
            match OpenOptions::new().write(true).create_new(true).open(&lock_path) {
                Ok(mut f) => {
                    let now_secs = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.as_secs())
                        .unwrap_or(0);
                    let _ = writeln!(
                        f,
                        "{{\"pid\":{},\"owner\":\"desktop-app\",\"port\":{},\"acquiredAtEpoch\":{}}}",
                        std::process::id(),
                        port,
                        now_secs
                    );
                    return Some(Self { path: lock_path });
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    // Reclaim stale locks (>45s old) left by crashed processes.
                    let stale = std::fs::metadata(&lock_path)
                        .and_then(|m| m.modified())
                        .and_then(|t| SystemTime::now().duration_since(t).map_err(|_| std::io::Error::new(std::io::ErrorKind::Other, "clock")))
                        .map(|age| age > Duration::from_secs(45))
                        .unwrap_or(false);
                    if stale {
                        let _ = std::fs::remove_file(&lock_path);
                        continue;
                    }
                    return None;
                }
                Err(_) => return None,
            }
        }
        None
    }

    /// Acquire the startup lock, waiting briefly if another process (e.g.
    /// LaunchAgent `supervise`) is already mid-startup. Stops waiting early
    /// whenever `should_stop()` returns true.
    fn acquire_or_wait<F>(port: u16, timeout: Duration, should_stop: F) -> Option<Self>
    where
        F: Fn() -> bool,
    {
        let start = std::time::Instant::now();
        loop {
            if let Some(lock) = Self::acquire_once(port) {
                return Some(lock);
            }
            if should_stop() || start.elapsed() >= timeout {
                return None;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
    }
}

impl Drop for DaemonStartupLock {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

impl DaemonManager {
    pub fn new(port: u16) -> Self {
        Self {
            child: Mutex::new(None),
            resource_dir: Mutex::new(None),
            stale_warning: Mutex::new(None),
            port,
        }
    }

    pub fn stale_server_warning(&self) -> Option<String> {
        self.stale_warning.lock().unwrap().clone()
    }

    fn set_stale_warning(&self, msg: Option<String>) {
        *self.stale_warning.lock().unwrap() = msg;
    }

    pub fn set_resource_dir(&self, dir: PathBuf) {
        let mut lock = self.resource_dir.lock().unwrap();
        *lock = Some(dir);
    }

    pub fn is_running(&self) -> bool {
        let url = format!("http://127.0.0.1:{}/api/version", self.port);
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_millis(800))
            .build();

        if let Ok(client) = client {
            if let Ok(res) = client.get(&url).send() {
                return res.status().is_success();
            }
        }
        false
    }

    pub fn is_matching_running(&self) -> bool {
        self.probe_running_server() == RunningServerKind::MatchingLocalRouter
    }

    pub fn wait_until_ready(&self, timeout: Duration) -> bool {
        let start = std::time::Instant::now();
        while start.elapsed() < timeout {
            if self.is_running() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        self.is_running()
    }

    fn probe_running_server(&self) -> RunningServerKind {
        let health_url = format!("http://127.0.0.1:{}/api/health", self.port);
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_millis(800))
            .build();

        if let Ok(client) = client {
            if let Ok(res) = client.get(&health_url).send() {
                if res.status().is_success() {
                    if let Ok(body) = res.json::<serde_json::Value>() {
                        return classify_health_payload(&body, EXPECTED_APP_VERSION);
                    }
                }
            }
        }
        if self.is_running() {
            RunningServerKind::ForeignServer
        } else {
            RunningServerKind::Offline
        }
    }

    pub fn ensure_started(&self) {
        match self.probe_running_server() {
            RunningServerKind::MatchingLocalRouter => {
                self.set_stale_warning(None);
                println!(
                    "[daemon] Local Router daemon v{} is already running on port {}",
                    EXPECTED_APP_VERSION, self.port
                );
                return;
            }
            RunningServerKind::ForeignServer => {
                self.set_stale_warning(None);
                println!(
                    "[daemon] Another server is already listening on port {}; leaving it untouched.",
                    self.port
                );
                return;
            }
            RunningServerKind::StaleLocalRouter(found_ver) => {
                let _startup_lock = DaemonStartupLock::acquire_or_wait(
                    self.port,
                    Duration::from_secs(20),
                    || self.is_matching_running(),
                );
                if self.is_matching_running() {
                    self.set_stale_warning(None);
                    return;
                }
                let found_label = found_ver.clone().unwrap_or_else(|| "legacy".to_string());
                let Some(launcher) = self.resolve_launcher() else {
                    self.set_stale_warning(Some(format!(
                        "Older server ({}) on :{} — install Node.js or restart external daemon",
                        found_label, self.port
                    )));
                    eprintln!(
                        "[daemon] Stale Local Router ({:?}) detected on port {}, but no bundled/local launcher is available to replace it.",
                        found_ver, self.port
                    );
                    return;
                };
                println!(
                    "[daemon] Stale Local Router daemon ({}) detected on port {}; upgrading to v{}...",
                    found_label,
                    self.port,
                    EXPECTED_APP_VERSION
                );
                self.kill_owned_child();
                self.stop_via_state_file();
                for _ in 0..8 {
                    if !self.is_running() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(250));
                }
                if self.is_running() {
                    self.stop_via_cli();
                    for _ in 0..8 {
                        if !self.is_running() {
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(250));
                    }
                }
                if self.is_running() {
                    self.stop_via_verified_port_owner();
                    for _ in 0..10 {
                        if !self.is_running() {
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(250));
                    }
                }
                if self.is_running() {
                    self.set_stale_warning(Some(format!(
                        "Older server ({}) still holds :{} — run `local-router stop` in WSL/terminal then Restart Server",
                        found_label, self.port
                    )));
                    eprintln!(
                        "[daemon] Port {} remained busy after stopping stale daemon (possibly started in WSL/another session).",
                        self.port
                    );
                    return;
                }
                self.set_stale_warning(None);
                self.spawn_and_wait(&launcher);
                return;
            }
            RunningServerKind::Offline => {
                self.set_stale_warning(None);
            }
        }

        let _startup_lock = DaemonStartupLock::acquire_or_wait(
            self.port,
            Duration::from_secs(20),
            || self.is_running(),
        );
        if self.is_running() {
            return;
        }
        println!("[daemon] Starting Local Router daemon on port {}...", self.port);

        let Some(launcher) = self.resolve_launcher() else {
            let exe = std::env::current_exe()
                .map(|p| p.display().to_string())
                .unwrap_or_else(|_| "<unknown>".to_string());
            eprintln!(
                "[daemon] Cannot locate the Local Router server.\n  \
                 Tried: (1) bundled desktop server in app resources\n  \
                        (2) a repo root (package.json name \"local-router\" + build/index.js) above {}\n  \
                        (3) a `local-router` shim on PATH (~/.local/bin/local-router).\n  \
                 Install Node.js or run `npm run setup` inside the repo.",
                exe
            );
            return;
        };

        self.spawn_and_wait(&launcher);
    }

    fn spawn_and_wait(&self, launcher: &ServerLauncher) {
        match self.spawn_command(launcher).spawn() {
            Ok(child) => {
                let mut lock = self.child.lock().unwrap();
                *lock = Some(child);
                println!("[daemon] Spawned Local Router background process.");
            }
            Err(e) => {
                eprintln!("[daemon] Failed to spawn Local Router process: {}", e);
                return;
            }
        }

        // Wait up to 30 seconds for cold daemon startup (PQC vault sync + catalog reconcile)
        if self.wait_until_ready(Duration::from_secs(30)) {
            println!(
                "[daemon] Local Router daemon is online and responsive on port {}.",
                self.port
            );
        } else {
            eprintln!(
                "[daemon] Local Router daemon did not answer on port {} within 30s; webview will continue polling.",
                self.port
            );
        }
    }

    /// Restart the daemon unconditionally (explicit user action from the tray
    /// or version-mismatch banner). Also stops a daemon started outside the app
    /// via CLI stop / tracked state file.
    pub fn restart(&self) {
        let _startup_lock = DaemonStartupLock::acquire_or_wait(
            self.port,
            Duration::from_secs(10),
            || false,
        );
        println!("[daemon] Restarting Local Router daemon...");
        self.kill_owned_child();
        self.stop_via_state_file();
        for _ in 0..8 {
            if !self.is_running() {
                break;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        if self.is_running() {
            self.stop_via_cli();
            for _ in 0..8 {
                if !self.is_running() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(250));
            }
        }
        if self.is_running() {
            self.stop_via_verified_port_owner();
            for _ in 0..8 {
                if !self.is_running() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(250));
            }
        }
        // Give the OS a beat to release the listen port before rebinding.
        std::thread::sleep(Duration::from_millis(350));
        self.ensure_started();
    }

    /// Stop the daemon if this app started it. A daemon started elsewhere
    /// (e.g. `local-router start` from a terminal) is left running.
    pub fn stop(&self) {
        if self.kill_owned_child() {
            // Bundled servers exit directly when killed above; only invoke the
            // external CLI stop if a detached launcher left port 11434 live.
            if self.is_running() {
                self.stop_via_state_file();
                std::thread::sleep(Duration::from_millis(250));
            }
            if self.is_running() {
                self.stop_via_cli();
            }
            println!("[daemon] Stopped the Local Router daemon owned by this app.");
        } else {
            println!("[daemon] Daemon was not started by this app; leaving it running.");
        }
    }

    fn resolve_bundled_server(&self) -> Option<PathBuf> {
        let res_dir = self.resource_dir.lock().unwrap().clone()?;
        let candidates = [
            res_dir.join("server").join("local-router-server.cjs"),
            res_dir.join("resources").join("server").join("local-router-server.cjs"),
        ];
        candidates.into_iter().find(|p| p.is_file())
    }

    fn resolve_launcher(&self) -> Option<ServerLauncher> {
        let prefer_repo = cfg!(debug_assertions)
            || matches!(
                std::env::var("LOCAL_ROUTER_USE_REPO_DAEMON").as_deref(),
                Ok("1") | Ok("true") | Ok("yes")
            );
        if prefer_repo {
            if let Some(root) = find_repo_root() {
                return Some(ServerLauncher::Repo(root));
            }
        }
        if let Some(bundle) = self.resolve_bundled_server() {
            return Some(ServerLauncher::Bundled(bundle));
        }
        if let Some(root) = find_repo_root() {
            return Some(ServerLauncher::Repo(root));
        }
        if shim_available() {
            return Some(ServerLauncher::PathShim);
        }
        None
    }

    /// Command that starts the daemon for the resolved launcher. Absolute
    /// paths / PATH-shim forms only — never a bare `node build/index.js`
    /// relative to an arbitrary cwd.
    fn spawn_command(&self, launcher: &ServerLauncher) -> Command {
        let node_bin = find_node_binary();
        let mut cmd = match launcher {
            ServerLauncher::Bundled(bundle_path) => {
                let mut c = Command::new(&node_bin);
                c.arg(bundle_path);
                c.env("PORT", self.port.to_string());
                c.env("LOCAL_ROUTER_FORCE_SERVE", "true");
                c.env("LOCAL_ROUTER_BUNDLED_VERSION", EXPECTED_APP_VERSION);
                if let Some(parent) = bundle_path.parent() {
                    c.current_dir(parent);
                }
                c
            }
            ServerLauncher::Repo(root) => {
                let cli = root.join("bin").join("local-router.js");
                let mut c = Command::new(&node_bin);
                if cli.is_file() {
                    c.arg(&cli).arg("start").arg("--port").arg(self.port.to_string());
                } else {
                    // Partial checkout without the CLI: run the built server
                    // directly with an absolute path.
                    c.arg(root.join("build").join("index.js"));
                    c.env("PORT", self.port.to_string());
                }
                c.current_dir(root);
                c
            }
            ServerLauncher::PathShim => shim_command("start", self.port),
        };
        no_window(&mut cmd);
        pass_inbound_access_key(&mut cmd);
        sanitize_child_path_for_macos(&mut cmd);
        cmd
    }

    /// Command that stops an externally-started daemon via the CLI, when available.
    fn stop_command(&self) -> Option<Command> {
        let mut cmd = if let Some(root) = find_repo_root() {
            let cli = root.join("bin").join("local-router.js");
            if !cli.is_file() {
                return None;
            }
            let mut c = Command::new(find_node_binary());
            c.arg(&cli).arg("stop").arg("--port").arg(self.port.to_string());
            c.current_dir(root);
            c
        } else if shim_available() {
            shim_command("stop", self.port)
        } else {
            return None;
        };
        no_window(&mut cmd);
        Some(cmd)
    }

    fn stop_via_cli(&self) {
        let Some(mut cmd) = self.stop_command() else {
            return;
        };
        cmd.stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let Ok(mut child) = cmd.spawn() else {
            eprintln!("[daemon] Failed to spawn the CLI stop command.");
            return;
        };
        // Bound CLI stop to 5s so a symlinked external-volume CLI blocked by
        // macOS TCC or a stalled WSL bridge can never freeze app quit/restart.
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        loop {
            match child.try_wait() {
                Ok(Some(status)) => {
                    if status.success() {
                        println!("[daemon] Stopped Local Router via the CLI.");
                    } else {
                        eprintln!("[daemon] CLI stop exited with {}.", status);
                    }
                    return;
                }
                Ok(None) => {
                    if std::time::Instant::now() >= deadline {
                        eprintln!("[daemon] CLI stop timed out after 5s; killing helper.");
                        let _ = child.kill();
                        let _ = child.wait();
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
                Err(e) => {
                    eprintln!("[daemon] Failed waiting on CLI stop: {}", e);
                    let _ = child.kill();
                    let _ = child.wait();
                    return;
                }
            }
        }
    }

    /// Standalone fallback for stopping a tracked stale Local Router process
    /// via `~/.config/local-router/proxy-state.json` when no CLI shim exists.
    fn stop_via_state_file(&self) {
        let Some(home) = user_home_dir() else {
            return;
        };
        let state_path = home
            .join(".config")
            .join("local-router")
            .join("proxy-state.json");
        let Ok(raw) = std::fs::read_to_string(&state_path) else {
            return;
        };
        let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) else {
            return;
        };
        let state_port = parsed
            .get("port")
            .and_then(|v| v.as_u64())
            .unwrap_or(self.port as u64);
        if state_port != self.port as u64 {
            return;
        }
        let Some(pid) = parsed.get("pid").and_then(|v| v.as_u64()) else {
            return;
        };
        if pid <= 1 || pid == std::process::id() as u64 {
            return;
        }
        let Some(cmdline) = process_command_line(pid) else {
            return;
        };
        if !command_line_is_local_router_server(&cmdline) {
            eprintln!(
                "[daemon] Ignoring stale proxy-state.json PID {}: command line did not match Local Router server.",
                pid
            );
            return;
        }
        terminate_pid(pid);
    }

    /// Fail-closed fallback when `proxy-state.json` is stale or missing (for
    /// example an orphaned older Desktop App server left holding port 11434).
    /// Requires BOTH:
    ///   1. HTTP health probe confirms `127.0.0.1:<port>` is Local Router
    ///      (never `ForeignServer`), AND
    ///   2. OS process command-line inspection confirms the listening PID is a
    ///      Local Router Node server before calling `terminate_pid`.
    fn stop_via_verified_port_owner(&self) {
        if !matches!(
            self.probe_running_server(),
            RunningServerKind::StaleLocalRouter(_) | RunningServerKind::MatchingLocalRouter
        ) {
            return;
        }
        let self_pid = std::process::id() as u64;
        for pid in find_listening_pids_on_port(self.port) {
            if pid <= 1 || pid == self_pid {
                continue;
            }
            let Some(cmdline) = process_command_line(pid) else {
                continue;
            };
            if command_line_is_local_router_server(&cmdline) {
                println!(
                    "[daemon] Stopping verified orphaned Local Router server PID {} on port {}.",
                    pid, self.port
                );
                terminate_pid(pid);
            } else {
                eprintln!(
                    "[daemon] Refusing to terminate PID {} on port {}: command line did not match Local Router server.",
                    pid, self.port
                );
            }
        }
    }

    fn kill_owned_child(&self) -> bool {
        let mut lock = self.child.lock().unwrap();
        match lock.take() {
            Some(mut child) => {
                let _ = child.kill();
                let _ = child.wait();
                true
            }
            None => false,
        }
    }
}

fn classify_health_payload(body: &serde_json::Value, expected_version: &str) -> RunningServerKind {
    let app_name = body.get("app").and_then(|v| v.as_str());
    let app_version = body
        .get("appVersion")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let is_local_router = app_name == Some("local-router")
        || (body.get("status").and_then(|v| v.as_str()).is_some()
            && body
                .get("limits")
                .and_then(|v| v.get("streamFirstByteMs"))
                .is_some()
            && body
                .get("state")
                .and_then(|v| v.get("configDir"))
                .is_some());

    if !is_local_router {
        return RunningServerKind::ForeignServer;
    }

    if app_version.as_deref() == Some(expected_version) {
        RunningServerKind::MatchingLocalRouter
    } else {
        RunningServerKind::StaleLocalRouter(app_version)
    }
}

fn user_home_dir() -> Option<PathBuf> {
    if let Some(h) = std::env::var_os("HOME") {
        if !h.is_empty() {
            return Some(PathBuf::from(h));
        }
    }
    if let Some(h) = std::env::var_os("USERPROFILE") {
        if !h.is_empty() {
            return Some(PathBuf::from(h));
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn terminate_pid(pid: u64) {
    let mut cmd = Command::new("taskkill");
    cmd.args(["/PID", &pid.to_string(), "/T", "/F"]);
    no_window(&mut cmd);
    let _ = cmd.output();
}

#[cfg(not(target_os = "windows"))]
fn terminate_pid(pid: u64) {
    let _ = Command::new("kill")
        .args(["-TERM", &pid.to_string()])
        .output();
}

#[cfg(any(target_os = "windows", test))]
fn address_matches_exact_port(addr: &str, port: u16) -> bool {
    let port_str = port.to_string();
    addr.rsplit_once(':')
        .map(|(_, p)| p == port_str)
        .unwrap_or(false)
}

#[cfg(any(target_os = "windows", test))]
fn parse_netstat_listening_pids(output: &str, port: u16) -> Vec<u64> {
    let mut pids = Vec::new();
    for line in output.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 5 {
            continue;
        }
        if !cols[0].eq_ignore_ascii_case("TCP") {
            continue;
        }
        if !cols[3].eq_ignore_ascii_case("LISTENING") {
            continue;
        }
        if !address_matches_exact_port(cols[1], port) {
            continue;
        }
        if let Ok(pid) = cols[cols.len() - 1].parse::<u64>() {
            if pid > 1 && !pids.contains(&pid) {
                pids.push(pid);
            }
        }
    }
    pids
}

#[cfg(any(not(target_os = "windows"), test))]
fn parse_lsof_pids(output: &str) -> Vec<u64> {
    let mut pids = Vec::new();
    for line in output.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix('p') {
            if let Ok(pid) = rest.parse::<u64>() {
                if pid > 1 && !pids.contains(&pid) {
                    pids.push(pid);
                }
            }
        }
    }
    pids
}

/// Fail-closed allowlist verifying a candidate PID's command line is an actual
/// Local Router Node server process (never Ollama, cloudflared, GUI binaries,
/// or unrelated Node servers).
fn command_line_is_local_router_server(cmdline: &str) -> bool {
    let lower = cmdline.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return false;
    }
    if lower.contains("local-router.exe") || lower.contains("ollama") || lower.contains("cloudflared") {
        return false;
    }
    let normalized = lower.replace('\\', "/");
    if normalized.contains("local-router-server.cjs") {
        return true;
    }
    normalized.contains("local-router")
        && (normalized.contains("/build/index.js")
            || normalized.contains("/src/index.ts")
            || normalized.contains("/bin/local-router.js"))
}

#[cfg(target_os = "windows")]
fn find_listening_pids_on_port(port: u16) -> Vec<u64> {
    let mut cmd = Command::new("netstat");
    cmd.args(["-ano"]);
    no_window(&mut cmd);
    if let Ok(out) = cmd.output() {
        if out.status.success() {
            let pids = parse_netstat_listening_pids(&String::from_utf8_lossy(&out.stdout), port);
            if !pids.is_empty() {
                return pids;
            }
        }
    }
    let mut ps = Command::new("powershell");
    ps.args([
        "-NoProfile",
        "-Command",
        &format!(
            "(Get-NetTCPConnection -LocalPort {} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique) -join ','",
            port
        ),
    ]);
    no_window(&mut ps);
    let mut pids = Vec::new();
    if let Ok(out) = ps.output() {
        if out.status.success() {
            for tok in String::from_utf8_lossy(&out.stdout).split(|c: char| c == ',' || c.is_whitespace()) {
                if let Ok(pid) = tok.trim().parse::<u64>() {
                    if pid > 1 && !pids.contains(&pid) {
                        pids.push(pid);
                    }
                }
            }
        }
    }
    pids
}

#[cfg(not(target_os = "windows"))]
fn find_listening_pids_on_port(port: u16) -> Vec<u64> {
    if let Ok(out) = Command::new("lsof")
        .args(["-nP", &format!("-iTCP:{}", port), "-sTCP:LISTEN", "-Fp"])
        .output()
    {
        if out.status.success() {
            let pids = parse_lsof_pids(&String::from_utf8_lossy(&out.stdout));
            if !pids.is_empty() {
                return pids;
            }
        }
    }
    Vec::new()
}

#[cfg(target_os = "windows")]
fn process_command_line(pid: u64) -> Option<String> {
    let mut cmd = Command::new("powershell");
    cmd.args([
        "-NoProfile",
        "-Command",
        &format!(
            "(Get-CimInstance Win32_Process -Filter 'ProcessId={}').CommandLine",
            pid
        ),
    ]);
    no_window(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() { None } else { Some(text) }
}

#[cfg(not(target_os = "windows"))]
fn process_command_line(pid: u64) -> Option<String> {
    let out = Command::new("ps")
        .args(["-p", &pid.to_string(), "-o", "args="])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() { None } else { Some(text) }
}

/// Locate a usable Node.js executable across GUI launches (Finder, Windows
/// Start Menu, Linux desktop files) where PATH may be minimal.
fn find_node_binary() -> PathBuf {
    let exe_name = if cfg!(target_os = "windows") {
        "node.exe"
    } else {
        "node"
    };
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            if is_mac_removable_volume_path_no_traverse(&dir) {
                continue;
            }
            let candidate = dir.join(exe_name);
            if candidate.is_file() {
                return candidate;
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        let mut candidates = vec![
            PathBuf::from(r"C:\Program Files\nodejs\node.exe"),
            PathBuf::from(r"C:\Program Files (x86)\nodejs\node.exe"),
        ];
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(PathBuf::from(local).join("Programs").join("nodejs").join("node.exe"));
        }
        if let Some(found) = candidates.into_iter().find(|p| p.is_file()) {
            return found;
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let candidates = [
            PathBuf::from("/opt/homebrew/bin/node"),
            PathBuf::from("/usr/local/bin/node"),
            PathBuf::from("/usr/bin/node"),
        ];
        if let Some(found) = candidates.into_iter().find(|p| p.is_file()) {
            return found;
        }
    }
    PathBuf::from(exe_name)
}

/// Repo roots ship package.json with name "local-router" plus a built server.
fn is_repo_root(dir: &Path) -> bool {
    let Ok(text) = std::fs::read_to_string(dir.join("package.json")) else {
        return false;
    };
    let Ok(pkg) = serde_json::from_str::<serde_json::Value>(&text) else {
        return false;
    };
    pkg.get("name").and_then(|v| v.as_str()) == Some("local-router")
        && dir.join("build").join("index.js").is_file()
}

/// Walk up from the executable to the first enclosing repo root.
fn find_repo_root() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    exe.ancestors().skip(1).find(|dir| is_repo_root(dir)).map(Path::to_path_buf)
}

/// True when a `local-router` shim is reachable without a repo checkout.
fn shim_available() -> bool {
    let names: &[&str] = if cfg!(target_os = "windows") {
        &["local-router.cmd", "local-router.exe"]
    } else {
        &["local-router"]
    };
    if let Some(home) = user_home_dir() {
        let shim_dir = home.join(".local").join("bin");
        if names.iter().any(|n| shim_dir.join(n).is_file()) {
            return true;
        }
    }
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            if is_mac_removable_volume_path_no_traverse(&dir) {
                continue;
            }
            if names.iter().any(|n| dir.join(n).is_file()) {
                return true;
            }
        }
    }
    false
}

/// PATH-shim invocation. On Unix std searches PATH directly; on Windows
/// `cmd /C` performs the PATHEXT resolution needed to find the .cmd shim.
#[cfg(target_os = "windows")]
fn shim_command(subcommand: &str, port: u16) -> Command {
    let mut c = Command::new("cmd");
    c.args(["/C", "local-router", subcommand, "--port", &port.to_string()]);
    c
}

#[cfg(not(target_os = "windows"))]
fn shim_command(subcommand: &str, port: u16) -> Command {
    let mut c = Command::new("local-router");
    c.arg(subcommand).arg("--port").arg(port.to_string());
    c
}

/// Keep helper processes from flashing a console window on Windows.
#[cfg(target_os = "windows")]
fn no_window(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(target_os = "windows"))]
fn no_window(_cmd: &mut Command) {}

/// Inbound access control (2026-11-25): forward the operator's tunnel access
/// key to the daemon when the app's own environment carries one, so a daemon
/// started by the desktop app enforces the same public-surface gate as a
/// manually started one. Nothing is hardcoded here — the value only ever
/// flows from the app environment to the child process.
fn pass_inbound_access_key(cmd: &mut Command) {
    if let Ok(value) = std::env::var("LOCAL_ROUTER_ACCESS_KEY") {
        if !value.trim().is_empty() {
            cmd.env("LOCAL_ROUTER_ACCESS_KEY", value);
        }
    }
}

/// Detect whether `path` sits on `/Volumes/...` directly or through an ancestor
/// symlink using `symlink_metadata` + `read_link` only (never traversing into
/// `/Volumes/...`, avoiding macOS TCC Removable Volumes prompts).
#[cfg(target_os = "macos")]
fn is_mac_removable_volume_path_no_traverse(path: &Path) -> bool {
    let raw = path.to_string_lossy();
    if raw.starts_with("/Volumes/") || raw.eq_ignore_ascii_case("/Volumes") {
        return true;
    }
    let mut acc = PathBuf::new();
    for comp in path.components() {
        acc.push(comp);
        if let Ok(meta) = std::fs::symlink_metadata(&acc) {
            if meta.file_type().is_symlink() {
                if let Ok(target) = std::fs::read_link(&acc) {
                    let target_str = target.to_string_lossy();
                    if target_str.starts_with("/Volumes/") || target_str.eq_ignore_ascii_case("/Volumes") {
                        return true;
                    }
                }
            }
        }
    }
    false
}

#[cfg(not(target_os = "macos"))]
fn is_mac_removable_volume_path_no_traverse(_path: &Path) -> bool {
    false
}

#[cfg(target_os = "macos")]
fn sanitize_child_path_for_macos(cmd: &mut Command) {
    if let Some(paths) = std::env::var_os("PATH") {
        let kept: Vec<PathBuf> = std::env::split_paths(&paths)
            .filter(|dir| !dir.as_os_str().is_empty() && !is_mac_removable_volume_path_no_traverse(dir))
            .collect();
        if let Ok(joined) = std::env::join_paths(kept) {
            cmd.env("PATH", joined);
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn sanitize_child_path_for_macos(_cmd: &mut Command) {}

#[cfg(test)]
mod tests {
    use super::{
        classify_health_payload, command_line_is_local_router_server,
        is_mac_removable_volume_path_no_traverse, parse_lsof_pids,
        parse_netstat_listening_pids, RunningServerKind,
    };
    use serde_json::json;

    #[test]
    fn mac_removable_volume_detector_matches_direct_volumes_prefix_on_macos() {
        let vol = std::path::PathBuf::from("/Volumes")
            .join("example-drive")
            .join("bin");
        let local = std::path::Path::new("/usr/local/bin");
        assert_eq!(
            is_mac_removable_volume_path_no_traverse(&vol),
            cfg!(target_os = "macos")
        );
        assert!(!is_mac_removable_volume_path_no_traverse(local));
    }

    #[test]
    fn netstat_parser_matches_exact_ipv4_and_ipv6_ports_only() {
        let sample = "\
  Proto  Local Address          Foreign Address        State           PID
  TCP    127.0.0.1:11434        0.0.0.0:0              LISTENING       27304
  TCP    [::1]:11434            [::]:0                 LISTENING       27304
  TCP    127.0.0.1:211434       0.0.0.0:0              LISTENING       99999
  TCP    127.0.0.1:11434        127.0.0.1:54321        ESTABLISHED     88888
  UDP    127.0.0.1:11434        *:*                                    77777
";
        assert_eq!(parse_netstat_listening_pids(sample, 11434), vec![27304]);
    }

    #[test]
    fn lsof_parser_extracts_unique_valid_pids() {
        let sample = "p36144\nf898\np36144\np1\np42680\n";
        assert_eq!(parse_lsof_pids(sample), vec![36144, 42680]);
    }

    #[test]
    fn local_router_server_cmdline_allowlist_accepts_servers() {
        assert!(command_line_is_local_router_server(
            r#""C:\Program Files\nodejs\node.exe" "\\?\C:\ProgramData\Local Router\server\local-router-server.cjs""#
        ));
        assert!(command_line_is_local_router_server(
            "/usr/local/bin/node /Applications/Local Router.app/Contents/Resources/server/local-router-server.cjs"
        ));
        assert!(command_line_is_local_router_server(
            "node /opt/workspace/local-router/build/index.js"
        ));
    }

    #[test]
    fn local_router_server_cmdline_allowlist_rejects_foreign_and_gui() {
        assert!(!command_line_is_local_router_server(""));
        assert!(!command_line_is_local_router_server("/usr/local/bin/ollama serve"));
        assert!(!command_line_is_local_router_server(
            r#""C:\Program Files\Local Router\local-router.exe""#
        ));
        assert!(!command_line_is_local_router_server("node /tmp/my-other-app/server.js"));
        assert!(!command_line_is_local_router_server(
            "/opt/homebrew/bin/cloudflared tunnel run --token-file /tmp/local-router.token"
        ));
    }

    #[test]
    fn matching_local_router_version_is_kept() {
        let payload = json!({
            "ok": true,
            "app": "local-router",
            "appVersion": "1.2.12",
            "status": "serving"
        });
        assert_eq!(
            classify_health_payload(&payload, "1.2.12"),
            RunningServerKind::MatchingLocalRouter
        );
    }

    #[test]
    fn older_local_router_version_triggers_upgrade() {
        let payload = json!({
            "ok": true,
            "app": "local-router",
            "appVersion": "1.2.10",
            "status": "serving"
        });
        assert_eq!(
            classify_health_payload(&payload, "1.2.12"),
            RunningServerKind::StaleLocalRouter(Some("1.2.10".to_string()))
        );
    }

    #[test]
    fn legacy_local_router_without_app_version_triggers_upgrade() {
        let payload = json!({
            "ok": true,
            "status": "serving",
            "state": { "configDir": "/home/user/.config/local-router" },
            "limits": { "streamFirstByteMs": 60000 }
        });
        assert_eq!(
            classify_health_payload(&payload, "1.2.12"),
            RunningServerKind::StaleLocalRouter(None)
        );
    }

    #[test]
    fn foreign_server_health_is_never_classified_as_local_router() {
        let payload = json!({ "status": "ok", "version": "0.6.4" });
        assert_eq!(
            classify_health_payload(&payload, "1.2.12"),
            RunningServerKind::ForeignServer
        );
    }
}
