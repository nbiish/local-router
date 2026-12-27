# Task: Bundle pqc-secrets Inside Desktop App & Bound CLI Stop/Export Timeouts (v1.2.22)

- **Branch:** `fix/bundle-pqc-cli-and-bounded-stop-v1222`
- **Plan:** `.agents/plans/2026-12-27-17-bundle-pqc-cli-and-bounded-stop-v1222.md`
- **Status:** Verified locally; opening PR #91
- **Scope:**
  - `scripts/bundle-desktop-server.mjs` — copy `bin/pqc-secrets`, `bin/pqc-secrets.cmd`, and `bin/pqc-secrets.darwin-arm64` into `src-tauri/resources/server/bin/` with `0o755` POSIX permissions and fail-closed verification.
  - `src-tauri/tauri.conf.json` — include `server/bin/pqc-secrets*` in `bundle.resources` and bump version to `1.2.22`.
  - `src/pqc-bin-path.ts` — self-heal `0o755` execute bits on bundled `server/bin/pqc-secrets` + `pqc-secrets.darwin-arm64` if an archive unpacker strips permissions.
  - `src/index.ts` — tighten startup `execPqcBin(['export'])` timeout from `120000ms` to `15000ms` and close child stdin (`stdio: ['ignore', 'pipe', 'pipe']`) when no input is piped.
  - `src-tauri/src/daemon.rs` — skip external CLI stop in `stop()` when `kill_owned_child()` already terminated the bundled server, prefer `stop_via_state_file()` ahead of `stop_via_cli()` in `restart()` and stale-version upgrades, and enforce a hard 5-second timeout in `stop_via_cli()`.
  - `tests/desktop-bundle-smoke.test.mjs` — assert bundled `bin/pqc-secrets*` helpers exist and `getPqcBinPath({ bundleDir })` resolves inside `<bundleDir>/bin`.
  - Version bump to `1.2.22` across `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, and `.github/workflows/desktop-release.yml`.
- **Verification:**
  - `npm run build && npm run build:desktop-server` — passed (`local-router-server.cjs` 2.98 MB + 3 bundled PQC helpers)
  - `cargo test --manifest-path src-tauri/Cargo.toml` — 8/8 passed, 0 warnings
  - `cargo check --manifest-path src-tauri/Cargo.toml --all-targets` — 0 warnings, 0 errors
  - `node --test tests/desktop-bundle-smoke.test.mjs tests/tauri-dnd-config.test.mjs` — 4/4 passed
