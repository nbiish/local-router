# Task: Unified Physical Machine Identity Across Terminal Environments

- **Branch:** `feat/unified-physical-machine-identity`
- **Plan:** `.agents/plans/2026-12-28-21-unified-physical-machine-identity.md`
- **Companion Control-Plane PR:** `nbiish/local-router-dot-com#45` (`feat/physical-machine-quota-dedup`, 130/130 tests + Cloudflare Pages + license-sync/guard green)
- **Status:** Verified locally; ready for PR & CI
- **Scope:** `src/config-paths.ts`, `src/pqc-entitlement.ts`, `src/routes/config-api.ts`, `bin/localrouter.js`, `src/ui/pages/account.ts`, `package.json`, `tests/machine-identity-wsl-interop.test.mjs`.

## Verification Record
- `npm run build && npm run build:desktop-server` → passed (`local-router-server.cjs` 2.99 MB + 3 PQC helpers).
- Targeted tests (`tests/machine-identity-wsl-interop.test.mjs`, `tests/pqc-entitlement.test.mjs`, `tests/ui-page-scripts-parse.test.mjs`, `tests/desktop-bundle-smoke.test.mjs`, `tests/team-scoped-subkeys.test.mjs`, `tests/fallback-cloud-sync.test.mjs`, `node --check bin/localrouter.js`) → **33/33 passed**.
- Full `npm test` → **591/593 passed** (13 skipped; 2 pre-existing host-state failures verified identically on `main` `e011cac`: `antigravity-auth-platform-detect.test.mjs:166` reading local Cursor DB, and `inbound-auth.test.mjs:195` reading local paired macOS lease — confirmed 100% passing under isolated `LOCAL_ROUTER_CONFIG_DIR`).
- `npm run opsec:check` → **PASS (0 active findings across 21 rules)**.
- `cargo test --manifest-path src-tauri/Cargo.toml` → **12/12 passed**.
- Live read-only WSL interop verification (`ssh wsl`) → confirmed `spawnSync('/mnt/c/Windows/System32/reg.exe', ...)` returns Windows `MachineGuid` (`status 0`) and `spawnSync('/mnt/c/Windows/System32/cmd.exe', ['/c', 'echo', '%USERPROFILE%'])` returns the Windows host user profile path cleanly even over non-interactive SSH without `WSL_DISTRO_NAME`.
