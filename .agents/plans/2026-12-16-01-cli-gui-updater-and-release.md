---
plan_format: ainish/plan/v1
slug: cli-gui-updater-and-release
date: 2026-12-16
status: implementing
branch: feat/cli-update-gui
worktree: /Volumes/1tb-sandisk/code-external/local-router-feat-cli-update-gui
task_record: .agents/tasks/2026-12-16-01-cli-gui-updater-and-release.md
operator: antigravity
---

# Plan: CLI Desktop GUI Updater (`local-router update`) and Signed v1.2.6 Release

## 1. Problem

Running `local-router update` only pulls and rebuilds the Node/TypeScript proxy checkout, leaving any installed Tauri desktop application (`Local Router.app` / Windows / Linux) on an older version. Worse, `cmdUpdate` and `cmdCheckUpdate` in `bin/local-router.js` call `/api/apply-update` and `/api/check-updates` with HTTP `GET` instead of `POST`, causing the running-server path to silently 404 and skip restarting the daemon. In addition, the latest sidebar UI fix (PR #49) and this CLI improvement need to be shipped in a signed `v1.2.6` release so all desktop applications (including the operator's currently running `v1.2.3` app) can query `https://local-router.com/updates/latest.json` and click **Install** to verify the end-to-end updater.

## 2. Anchor Facts

- `bin/local-router.js` `cmdCheckUpdate` (`L1891`) and `cmdUpdate` (`L1917`) call `fetchWithTimeout(url, timeout)` without `{ method: 'POST' }`, while `src/routes/config-api.ts` (`L1067`, `L1073`) registers `POST /api/check-updates` and `POST /api/apply-update` — verified by reading both files.
- `src-tauri/tauri.conf.json` embeds the minisign public key (`plugins.updater.pubkey`) and points `plugins.updater.endpoints` at `https://local-router.com/updates/latest.json` — verified by reading `src-tauri/tauri.conf.json`.
- Live `https://local-router.com/updates/latest.json` currently serves signed `1.2.5` artifacts for `darwin-aarch64`, `darwin-x86_64`, `windows-x86_64`, `windows-x86_64-nsis`, `windows-x86_64-msi`, `linux-x86_64`, and `linux-x86_64-rpm` — verified via `curl`.
- On this macOS host, `/Applications/Local Router.app` is currently `1.2.3` (running as PID `78901`) and `:11434` runs `/Volumes/1tb-sandisk/code-external/local-router/build/index.js` — verified via `defaults read`, `ps`, and `lsof`.
- `RELEASING.md` specifies 4 synchronized version files (`package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`) plus `package-lock.json` (`npm ci` clean), and pushing tag `vX.Y.Z` triggers `.github/workflows/desktop-release.yml` → `verify-manifest` → `promote-website-release.yml`.

## 3. Plan

### Goals

- Implement a pure-Node minisign Ed25519 signature verifier and cross-platform desktop GUI updater module at `bin/lib/gui-updater.js` using the exact public key from `src-tauri/tauri.conf.json` and signed manifest from `https://local-router.com/updates/latest.json`.
- Wire `local-router update` (with `--no-gui`, `--gui-only`, `--force-gui`) and `local-router check-update` in `bin/local-router.js` to fix the `POST` API calls, restart the running server properly, and additionally check/update installed desktop GUI bundles cleanly (relaunching if running on macOS).
- Add thorough unit and mock-HTTP end-to-end tests in `tests/cli-gui-updater.test.mjs` and register in `package.json` `test:integration`.
- Merge PR #49 and `feat/cli-update-gui`, release `v1.2.6` via `.github/workflows/desktop-release.yml` + `promote-website-release.yml`, verify `https://local-router.com/updates/latest.json` serves `1.2.6`, and rebuild/restart the local `:11434` server (leaving `/Applications/Local Router.app` on `v1.2.3`) so the operator can click **Install** in the running desktop app to test self-updating to `v1.2.6`.

### Non-goals

- Do not manually overwrite `/Applications/Local Router.app` before the operator clicks Install in the Tauri app.
- Do not introduce third-party npm packages for minisign verification; use built-in `node:crypto` Ed25519 + BLAKE2b-512.
- Do not silently escalate privileges (`sudo`) on Linux/macOS when an install target is not writable; fail closed with a clear operator message.

### Constraints and invariants

- **Fail-closed signature verification:** Never extract, swap, or execute any downloaded GUI artifact unless its minisign primary signature (`Ed` or prehashed `ED`), key ID, AND global trusted-comment signature all verify against the embedded public key.
- **HTTPS-only downloads** (loopback HTTP allowed only via explicit test override `LOCAL_ROUTER_UPDATE_MANIFEST_URL`).
- **Atomic swap with rollback** on macOS `.app` replacement; verify `CFBundleIdentifier === com.nbiish.localrouter` before swapping; delete only literal temporary staging directories created by `fs.mkdtempSync`.
- **No shell interpolation** of remote URLs, versions, or paths (`execFileSync`/`spawnSync` with argv arrays only).

### Proposed architecture

- `bin/lib/gui-updater.js`:
  - `parseMinisignPublicKey(base64Pubkey)` & `verifyMinisignSignature(dataBuf, base64Sig, base64Pubkey)` — pure `node:crypto` Ed25519 + BLAKE2b-512 verifier.
  - `compareSemver(a, b)` — deterministic semver comparator.
  - `selectManifestPlatform(manifest, platform, arch)` — picks the right signed target (`darwin-aarch64`, `darwin-x86_64`, `windows-x86_64-nsis` / `windows-x86_64`, `linux-x86_64`).
  - `detectInstalledGuiApps({ platform, env, homeDir })` — finds installed desktop bundles and their current version.
  - `fetchUpdateManifest(manifestUrl)` & `downloadAndVerifyAsset(asset, pubkey)` — HTTPS fetch + fail-closed minisign check.
  - `installMacOsAppArchive(archivePath, targets, opts)` — temp staging, `tar -xzf`, bundle ID verification, graceful quit of running app, atomic swap with rollback, relaunch if running.
  - `updateDesktopGui(opts)` — orchestrator called by `bin/local-router.js` `cmdUpdate`.
- `bin/local-router.js`:
  - Add `--no-gui`, `--gui-only`, `--force-gui` to `parseOptions()` and `usage()`.
  - Fix `cmdCheckUpdate()` (`POST /api/check-updates` + desktop GUI version check).
  - Fix `cmdUpdate()` (`POST /api/apply-update` + server restart + `updateDesktopGui()`).

### Files and symbols

- `bin/lib/gui-updater.js` — new signed desktop GUI updater module.
- `bin/local-router.js` — `usage`, `parseOptions`, `cmdCheckUpdate`, `cmdUpdate`.
- `tests/cli-gui-updater.test.mjs` — unit + local loopback mock-server tests for minisign verification, semver, platform selection, macOS archive extraction/swap, and CLI flags.
- `package.json` — add `tests/cli-gui-updater.test.mjs` to `test:integration`.

## 4. Clarifications

### 4.1 Mechanism for CLI updating the GUI
- **Question:** How should `local-router update` update the desktop GUI without requiring Rust/Cargo on end-user machines?
- **Selected:** Fetch `https://local-router.com/updates/latest.json`, cryptographically verify the platform artifact's minisign signature in pure Node.js against `src-tauri/tauri.conf.json`'s `plugins.updater.pubkey`, and atomically update the installed desktop app (with `--no-gui`, `--gui-only`, `--force-gui` flags).
- **asked:** resolved from code (`RELEASING.md` §6, `src-tauri/tauri.conf.json`, live `latest.json` manifest).

### 4.2 Keeping local `/Applications/Local Router.app` at `v1.2.3` until operator clicks Install
- **Question:** Should we update `/Applications/Local Router.app` directly before finishing?
- **Selected:** No — rebuild and restart only the local `:11434` server with the merged UI fix and publish `v1.2.6`, leaving `/Applications/Local Router.app` at `v1.2.3` so the operator can click **Install** inside the Tauri window to verify self-update end to end.
- **asked:** operator (explicitly requested in prompt).

## 5. Todos

- [x] **T1** Create isolated worktree `feat/cli-update-gui` from `origin/main`
- [x] **T2** Implement `bin/lib/gui-updater.js` with pure-Node minisign verification and cross-platform GUI install/swap
- [x] **T3** Wire `bin/local-router.js` (`cmdCheckUpdate`, `cmdUpdate`, flags, `POST` fix, `usage`)
- [x] **T4** Add `tests/cli-gui-updater.test.mjs` and register in `package.json`
- [x] **T5** Build, test, push `feat/cli-update-gui` PR, and confirm green CI
- [ ] **T6** Merge PR #49 and `feat/cli-update-gui`, open & merge `chore/release-1.2.6`, push tag `v1.2.6`, verify release + `latest.json`, and restart local `:11434` server

## 6. Verification

- `node --test tests/cli-gui-updater.test.mjs` — all minisign, semver, manifest, and macOS swap tests pass.
- `npm run build` and `npm ci` — clean exit 0.
- GitHub Actions CI (`ci.yml`, `security-audit.yml`, `desktop-release.yml`, `promote-website-release.yml`) — all green.
- `node scripts/verify-updater-manifest.mjs v1.2.6` and `curl -fsSL https://local-router.com/updates/latest.json` — reports `1.2.6` with all required platforms.

## 7. Open Decisions

- None.
