# Task: CLI Desktop GUI Updater (`local-router update`) and v1.2.6 Release Prep

- **Date (UTC):** 2026-12-16 01:25Z
- **Status:** done
- **Branch:** `feat/cli-update-gui`
- **Plan:** `.agents/plans/2026-12-16-01-cli-gui-updater-and-release.md`

## What Changed

- `bin/lib/gui-updater.js`: Added pure-Node minisign Ed25519 signature verifier (`Ed` + prehashed `ED` BLAKE2b-512 + key ID + global trusted-comment signature check against `src-tauri/tauri.conf.json` `plugins.updater.pubkey`), HTTPS-only manifest/asset downloader, semver comparator, platform detection, and cross-platform desktop GUI installer (macOS atomic bundle swap with rollback + quit/relaunch, Windows silent NSIS/MSI installer, Linux AppImage atomic swap or verified package path).
- `bin/local-router.js`: Fixed `cmdCheckUpdate` and `cmdUpdate` HTTP method (`POST /api/check-updates` and `POST /api/apply-update`), added `--no-gui`, `--gui-only`, `--force-gui` options, surfaced installed vs latest signed GUI version in `check-update`, and wired `updateDesktopGui()` into `local-router update`.
- `tests/cli-gui-updater.test.mjs` & `package.json`: Added 7 unit and loopback HTTP integration tests (minisign `Ed`/`ED`/tamper/key-mismatch/global-sig, semver, URL policy, platform mapping, signed macOS atomic swap + tamper fail-closed, CLI flags) and wired into `test:integration`.
- `bin/llms.txt`: Documented `bin/lib/gui-updater.js`.

## Verification

- `npm run build` && `node --test tests/cli-gui-updater.test.mjs tests/app-update-ui.test.mjs tests/verify-updater-manifest.test.mjs`: all passing.
- `node bin/local-router.js check-update`: read-back verified against live `:11434`, `/Applications/Local Router.app`, and `https://local-router.com/updates/latest.json`.
- Release `v1.2.6` (`08cbdac`, PR #51): `Desktop App Release` run `49694374036` (macOS Universal, Windows, Linux, `verify-manifest`, `production` branch) and `local-router-dot-com` run `49695700922` all succeeded; `https://local-router.com/updates/latest.json` live at `1.2.6`.
- Live operator self-update verified end to end: clicking **Install** inside `/Applications/Local Router.app` (`1.2.3`) updated it to `1.2.6` (`defaults read` → `1.2.6`; `local-router check-update` → `✓ Local Router is up to date.`).
