# Task: Fix Sidebar Update/Install Buttons and Light/Dark Theme Switcher

- **Date (UTC):** 2026-12-16 00:58Z
- **Status:** done
- **Branch:** `fix/sidebar-update-and-theme`
- **Plan:** `.agents/plans/2026-12-16-00-sidebar-update-and-theme-switch.md`

## What Changed

- `src/ui/pages/layout.ts`:
  - Replaced single-line `white-space:nowrap` updater markup with stacked `.app-update-text` + flex-wrapping `.app-update-actions` inside `.sidebar-footer` (`overflow: hidden; min-width: 0`) so **Install** (primary CTA) and **Check for updates** (secondary) stay cleanly inside the 240px sidebar without overlapping `.main-content`.
  - Added inline busy/disabled states (`Checking…`, `Installing…`), accurate idle/version vs up-to-date vs failed status rendering, single post-startup refresh when the 20s Tauri background check hasn't completed yet, and bounded `update_status` polling after `install_update` to surface background install failures.
  - Implemented `setTheme(mode)` (`light` -> `0`, `dark` -> `100`, `system` -> follows `prefers-color-scheme: dark` with live `matchMedia` change listener under `local-router-config-theme-mode`) and synchronized `#themeSelect` and `#colorSchemeScale` bidirectionally across reloads and slider drags.
- `tests/app-update-ui.test.mjs`: Added DOM/VM execution tests for the stacked updater layout, HTML escaping, failed/update-available states, and `setTheme` (`light`/`dark`/`system`) <-> `#colorSchemeScale` synchronization.
- `package.json`: Added `tests/app-update-ui.test.mjs` to `test:integration`.

## Verification

- `npm run build`: PASS (exit 0).
- Targeted UI/updater suite (`tests/app-update-ui.test.mjs`, `tests/ui-page-scripts-parse.test.mjs`, `tests/ollama-version-config-ui.test.mjs`, `tests/token-efficiency-page.test.mjs`, `tests/verify-updater-manifest.test.mjs`, `tests/providers-cross-search.integration.test.mjs`): 27/27 PASS.
- Full `npm test`: 510 PASS, 13 skipped, 3 pre-existing host-environment failures unrelated to UI (`tests/antigravity-auth-platform-detect.test.mjs:166` local Cursor DB token format; `tests/inbound-auth.test.mjs:142,195` expired local PQC lease).
- Unverified: Live Chrome DevTools visual check was blocked because Chrome remote debugging is not enabled on this host.
