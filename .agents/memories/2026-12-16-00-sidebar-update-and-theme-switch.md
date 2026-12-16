# Memory: Sidebar Updater & Theme Switch (2026-12-16)

- `#themeSelect` in `src/ui/pages/layout.ts` now calls `setTheme('light' | 'dark' | 'system')`, sharing `local-router-config-color-scheme-scale` (`0..100`) with `#colorSchemeScale` on `/config/providers` and tracking `system` mode in `local-router-config-theme-mode` with a live `prefers-color-scheme: dark` listener. Manual slider drags clear `system` mode and sync `#themeSelect` via the `clamped >= 67 ? 'dark' : 'light'` threshold.
- `.sidebar-footer` is 240px wide; `#appUpdateStatus` must keep status text (`.app-update-text`) stacked above wrapping `.app-update-actions` buttons and never use inline `white-space:nowrap` combining text + buttons, or buttons bleed behind `.main-content` cards.
- `tests/app-update-ui.test.mjs` is now wired into `package.json` `test:integration`.
