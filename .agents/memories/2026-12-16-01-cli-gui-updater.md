# Memory: CLI Desktop GUI Updater (2026-12-16)

- `local-router update` now updates both the Node/TypeScript CLI/server AND any installed Tauri desktop GUI app from `https://local-router.com/updates/latest.json`, verifying minisign Ed25519 signatures (`Ed` and prehashed `ED` BLAKE2b-512 + global trusted-comment signature) in pure Node.js (`bin/lib/gui-updater.js`) against `src-tauri/tauri.conf.json` `plugins.updater.pubkey`.
- Flags: `--no-gui` skips GUI update, `--gui-only` updates/installs only the GUI, `--force-gui` reinstalls even when semver matches.
- `bin/local-router.js` previously sent `GET` to `/api/check-updates` and `/api/apply-update` (which are `POST` routes); both now send `POST`.
