# Plan: Eliminate macOS TCC Removable-Volume Prompts on Dashboard Navigation

- **Date:** 2027-01-02 (UTC 10)
- **Base:** `origin/main` (`f419596`)
- **Branch:** `fix/macos-zero-tcc-removable-volume-prompts`
- **Status:** In progress

## Threat Model & Root Cause
- **Assets:** Unattended agent continuity, dashboard usability, and zero silent stalls behind macOS TCC modal prompts.
- **Forensic root causes verified via `tccd` + `codesign` + `PATH` audit:**
  1. Five `PATH` entries (including entry #1) resolve through symlinks onto an external `/Volumes/...` drive. `defaultChildPathEnv()`, `buildIsolatedCliEnv()`, `resolveCliBinary()`, `getPqcBinPath()`, and `src-tauri/src/daemon.rs` propagated those entries and called `stat()`/`realpath()` on them, causing `/usr/bin/env`, `/bin/sh`, and child CLIs to poke `/Volumes/...` on every spawn.
  2. `getSubscriptionUsageSummary({ refresh: false })` fired up to 3 `agy` subprocesses (`login --status`, `usage --json`, `models`) on passive `/config/fallback` navigation after 5 minutes.
  3. `/Applications/Local Router.app` was unsigned at the bundle level (`code object is not signed at all`, `Info.plist=not bound`, `Sealed Resources=none`), causing `tccd` to reject its own TCC requirement 480ms after clicking Allow and re-prompt continuously.

## Scope & Fixes
- [x] Add non-traversing macOS symlink-ancestor detector `isPathOnMacRemovableVolumeNoTraverse()` + `stripMacRemovablePathEntries()` in `src/pqc-bin-path.ts` (uses `lstatSync`/`readlinkSync` only; never `stat`/`realpath` on `/Volumes/...`).
- [x] Scrub removable-volume `PATH` entries in `defaultChildPathEnv()`, `buildIsolatedCliEnv()`, and `src-tauri/src/daemon.rs`; check local-disk candidates first in `resolveCliBinary()` and `getPqcBinPath()` without stat-probing removable dirs when a local binary exists.
- [x] Stop `getSubscriptionUsageSummary({ refresh: false })` from firing 3 `agy` subprocess bursts on passive page switches (raise passive cache TTLs, update auth freshness on successful `usage --json`, skip background `login --status` and `models` spawns when warm).
- [x] Deep-sign macOS `.app` bundles with `--identifier com.nbiish.localrouter` in `scripts/install-desktop.mjs` so `Info.plist` + `CodeResources` are bound and macOS TCC grants persist.
- [x] Add regression tests in `tests/macos-removable-volume-guard.test.mjs` and Rust tests in `src-tauri/src/daemon.rs`; verify `npm test`, `cargo test`, `build:desktop-server`, `opsec:check`, and live zero-TCC check on `/Applications/Local Router.app`.
