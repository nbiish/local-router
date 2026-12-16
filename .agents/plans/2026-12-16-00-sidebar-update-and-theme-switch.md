---
plan_format: ainish/plan/v1
slug: sidebar-update-and-theme-switch
date: 2026-12-16
status: done
branch: fix/sidebar-update-and-theme
worktree: /Volumes/1tb-sandisk/code-external/local-router-fix-sidebar-update-theme
task_record: .agents/tasks/2026-12-16-00-sidebar-update-and-theme-switch.md
operator: antigravity
---

# Plan: Fix Sidebar Update/Install Buttons and Light/Dark Theme Switcher

## 1. Problem

In the config UI sidebar footer (`.sidebar-footer`), two broken behaviors prevent routine use:

1. The update status row (`#appUpdateStatus`) renders `"Update vX.Y.Z available"`, `"Check for updates"`, and `"Install"` on one non-wrapping line (`white-space: nowrap`) inside a 240px sidebar, causing the buttons to overflow past the sidebar border and clip behind `.main-content` cards (such as Portable configuration). Additionally, clicking Check for updates or Install gives no inline sidebar busy/error state, and pre-check/failed Tauri updater labels render inaccurately as "Up to date".
2. The sidebar Theme `<select id="themeSelect" onchange="setTheme(this.value)">` does nothing because `setTheme` is undefined, and `applyThemeScale()` never syncs `#themeSelect` with the active theme scale (so Dark mode set via the `/config/providers` drag bar still shows "Light" in the sidebar dropdown).

## 2. Anchor Facts

- `#appUpdateStatus` markup and `renderAppUpdateStatus` / `checkForAppUpdates` / `installAppUpdate` live in `src/ui/pages/layout.ts` (`L523`, `L3952-L4048`) — verified directly by reading `src/ui/pages/layout.ts`.
- `#themeSelect` (`L524-L531`) calls `onchange="setTheme(this.value)"`, while `setTheme` is absent across the entire repo (`rg setTheme src/`) — verified by search.
- The working drag bar `#colorSchemeScale` on `src/ui/pages/providers.ts` (`L53`) calls `setThemeScale(this.value)` defined in `src/ui/pages/layout.ts` (`L444-L499`), persisting `0..100` under `local-router-config-color-scheme-scale` (`THEME_STORAGE_KEY`).
- Tauri updater commands `update_status`, `check_updates`, and `install_update` live in `src-tauri/src/updater.rs` (`L113-L171`); `install_update` spawns a background thread and updates `SharedUpdateState.label` to `"Update failed — Check for Updates"` on error while clearing `pending`.
- Existing UI contract tests live in `tests/app-update-ui.test.mjs` and assert `#appUpdateStatus`, `checkForAppUpdates`, `hydrateAppUpdateStatus`, `Check for updates`, `invoke('install_update')`, and absence of `/api/apply-update`.

## 3. Plan

### Goals

- Keep the sidebar updater status and action buttons cleanly contained inside `.sidebar-footer` (240px width) with stacked text + wrapped button row so neither "Check for updates" nor "Install" ever overflows or gets clipped behind main-content cards.
- Give the update/install buttons clear visual hierarchy (primary Install CTA when an update is available, secondary Check for updates), loading/disabled states while checking or installing, accurate status labels (idle/version vs up-to-date vs failed), and post-install failure detection via `update_status` polling.
- Implement `setTheme(mode)` (`light` -> scale 0, `dark` -> scale 100, `system` -> follows `prefers-color-scheme: dark` with live `matchMedia` listener) and keep `#themeSelect` and `#colorSchemeScale` bidirectionally synchronized across all config pages and reloads.

### Non-goals

- Do not alter the Rust Tauri updater binary or signing flow (`src-tauri/src/updater.rs`); preserve exact IPC command names and signed-updater invariants.
- Do not expose `/api/apply-update` from the browser UI.
- Do not redesign unrelated pages or cards (e.g., Portable configuration).

### Constraints and invariants

- Escape all dynamic strings (`available_version`, `current_version`, `latestCommit`, `label`) via `escapeHtml()` before writing to `innerHTML`.
- Keep backward compatibility with `local-router-config-color-scheme-scale` and `fvs-code-config-color-scheme-scale`.
- Keep all existing assertions in `tests/app-update-ui.test.mjs` green and wire it into `package.json` `test:integration`.
- Threat model: UI-only change in `src/ui/pages/layout.ts`; protect against DOM XSS in updater text, prevent accidental unsigned-update exposure, and clamp/allowlist `localStorage` values so malformed storage cannot break page boot.

### Proposed architecture

- **Sidebar updater (`.app-update-status`):** Replace inline `white-space:nowrap` concatenation with a vertical flex container: `.app-update-text` (wrappable status text) above `.app-update-actions` (wrapping flex row of full-legibility compact buttons). Track `appUpdateBusyState` (`'checking' | 'installing' | null`) and render buttons disabled with clear status copy while an operation is active; after `install_update`, poll `update_status` briefly to surface `"Update failed..."` if the desktop app did not restart.
- **Theme switch (`#themeSelect` <-> `#colorSchemeScale`):** Add `THEME_MODE_STORAGE_KEY = 'local-router-config-theme-mode'` alongside `THEME_STORAGE_KEY`. `setTheme('light' | 'dark')` clears system mode and persists scale `0` or `100`. `setTheme('system')` persists mode `'system'`, applies `systemThemeScale()`, and subscribes to `matchMedia('(prefers-color-scheme: dark)')` changes. `setThemeScale(val)` (the drag bar) clears system mode and persists `0..100`. `applyThemeScale()` updates CSS variables, `colorScheme`, `dataset.themeScale`, `dataset.themeMode`, `#colorSchemeScale`, `#colorSchemeValue`, and `#themeSelect`.

### Files and symbols

- `src/ui/pages/layout.ts` — CSS rules for `.sidebar-footer`, `.sidebar-support-link`, `.app-update-status`, `.app-update-text`, `.app-update-actions`, `.app-update-btn`; theme script (`setTheme`, `systemThemeScale`, `bindSystemThemeListener`, `applyThemeScale`, `setThemeScale`, `initializeThemeScale`); updater UI (`renderAppUpdateStatus`, `checkForAppUpdates`, `installAppUpdate`, `startInstallOutcomePoll`).
- `tests/app-update-ui.test.mjs` — expanded to verify stacked/non-overflowing updater layout, Install button hierarchy, busy/failed states, HTML escaping, and `setTheme` + `#themeSelect` / `#colorSchemeScale` bidirectional sync and `system` mode behavior in a simulated DOM/VM.
- `package.json` — added `tests/app-update-ui.test.mjs` to `test:integration`.

## 4. Clarifications

### 4.1 Update button layout inside 240px sidebar
- **Question:** How should status text and Update/Install buttons fit inside `.sidebar-footer`?
- **Selected:** Stack status text on its own wrapped line above a flex-wrap `.app-update-actions` row, with `Install` styled as primary CTA when an update is available and `Check for updates` as secondary.
- **asked:** resolved from code (`.sidebar` width is 240px with 20px horizontal padding = 200px inner width in `src/ui/pages/layout.ts:L250,L291`).

### 4.2 Mapping between `#themeSelect` (`light`/`dark`/`system`) and `#colorSchemeScale` (`0..100`)
- **Question:** How should the 3-option dropdown and continuous 0..100 slider stay in sync?
- **Selected:** `light` sets scale `0`, `dark` sets scale `100`, `system` tracks `prefers-color-scheme` (`100` if dark, `0` if light) via a separate `THEME_MODE_STORAGE_KEY`; manual slider drags clear `system` mode and sync `#themeSelect` using the existing `clamped >= 67 ? 'dark' : 'light'` threshold (matching `document.documentElement.style.colorScheme`).
- **asked:** resolved from code (`src/ui/pages/layout.ts:L426,L477`).

## 5. Todos

- [x] **T1** Cut isolated worktree `fix/sidebar-update-and-theme` from `origin/main`
- [x] **T2** Update `.sidebar-footer` and `#appUpdateStatus` CSS & JS in `src/ui/pages/layout.ts`
- [x] **T3** Implement `setTheme` + `#themeSelect` <-> `#colorSchemeScale` sync and `system` listener in `src/ui/pages/layout.ts`
- [x] **T4** Add unit/DOM-execution tests in `tests/app-update-ui.test.mjs` covering both fixes and wire into `package.json`
- [x] **T5** Build (`npm run build`), run targeted UI tests and `npm test`, and verify `plans-doctor`
- [x] **T6** Record task/COMMS/memory notes, push branch, and open PR

## 6. Verification

- `npm run build` — `tsc` exited 0 cleanly.
- `node --test --test-concurrency=1 tests/app-update-ui.test.mjs tests/ui-page-scripts-parse.test.mjs tests/ollama-version-config-ui.test.mjs tests/token-efficiency-page.test.mjs tests/verify-updater-manifest.test.mjs tests/providers-cross-search.integration.test.mjs` — 27/27 pass.
- `npm test` — 510 pass, 13 skipped, 3 pre-existing host-environment failures unrelated to UI (`tests/antigravity-auth-platform-detect.test.mjs:166` local Cursor DB token shape; `tests/inbound-auth.test.mjs:142,195` expired local PQC lease).
- `npm run verify:plans` — zero errors/warnings on `2026-12-16-00-sidebar-update-and-theme-switch.md`.

## 7. Open Decisions

- Live Chrome DevTools visual check could not connect on this host because Chrome remote debugging (`chrome://inspect/#remote-debugging`) is not enabled; interactive layout & theme verification was covered via Node `vm` DOM tests and CSS geometry inspection.
