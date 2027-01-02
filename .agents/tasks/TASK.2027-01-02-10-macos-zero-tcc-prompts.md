# TASK: Eliminate macOS TCC Removable-Volume Prompts on Dashboard Navigation

- **Date:** 2027-01-02 (UTC 10)
- **Plan:** `.agents/plans/2027-01-02-10-macos-zero-tcc-prompts.md`
- **Branch:** `fix/macos-zero-tcc-removable-volume-prompts`
- **Status:** done (PR opening)

## Verification
- `npm run build` (`tsc`): PASS
- Targeted Node tests (4 suites, 27 tests including `tests/macos-removable-volume-guard.test.mjs`): 27/27 PASS
- `npm run build:desktop-server`: PASS (3.26 MB, v1.2.31)
- `cargo test --manifest-path src-tauri/Cargo.toml`: 13/13 PASS
- `node scripts/check-english-only.mjs`: PASS
- `npm run opsec:check`: PASS

## Changes
- Added non-traversing macOS symlink-ancestor detector `isPathOnMacRemovableVolumeNoTraverse()` and `stripMacRemovablePathEntries()` in `src/pqc-bin-path.ts` (uses `lstatSync`/`readlinkSync` only; never `stat`/`realpath` on `/Volumes/...`).
- Scrubbed removable-volume `PATH` entries in `defaultChildPathEnv()` (`src/pqc-bin-path.ts`), `buildIsolatedCliEnv()` (`src/cli-subscription-bridge.ts`), and `sanitize_child_path_for_macos()` + `find_node_binary()` + `shim_available()` (`src-tauri/src/daemon.rs`).
- Reordered `candidateBinaryDirs()`, `resolveCliBinary()`, and `getPqcBinPath()` on macOS so verified local-disk binaries win before any removable-volume directory is ever stat-probed.
- Eliminated 3x `agy` subprocess bursts on passive `/config/fallback` navigation (`getSubscriptionUsageSummary({ refresh: false })`): raised passive TTLs (`15m` binary/usage, `30m` status, `60m` models), renewed auth freshness on successful `agy usage --json`, and skipped redundant background `agy login --status` / `agy models` spawns when caches are warm.
- Updated `scripts/install-desktop.mjs` to deep-sign macOS `.app` bundles (`codesign --force --deep --sign - --identifier com.nbiish.localrouter` + `--verify --deep --strict`) so `Info.plist` and `CodeResources` are bound for persistent macOS TCC grants.
- Added regression tests in `tests/macos-removable-volume-guard.test.mjs` and Rust unit tests in `src-tauri/src/daemon.rs`.
