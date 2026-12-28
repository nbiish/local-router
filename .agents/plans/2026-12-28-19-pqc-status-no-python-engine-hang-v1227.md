# Plan: Eliminate macOS /api/pqc/status 90-Second Freeze (v1.2.27)

- **Date (UTC):** `2026-12-28-19`
- **Branch:** `fix/pqc-status-no-python-engine-hang-v1227`
- **Base:** `origin/main` (`0c42075`)

## Threat Model
Inside the packaged macOS `Local Router.app`, `Resources/server/bin/` ships `pqc-secrets` + `pqc-secrets.darwin-arm64`, without the Python engine `.agents/skills/pqc-secrets/scripts/pqc_secrets.py`. Calling `GET /api/pqc/status` (triggered automatically on `/config/providers`) synchronously executed `pqc-secrets list` (60s timeout) and `pqc-secrets store --json` (30s timeout) on the Node event loop. Before checking whether `$PY_ENGINE` existed, `bin/pqc-secrets` ran `pqc_bootstrap env`, which spawned `python3 -c 'import shlex...'`, stalling 60–90 seconds in the macOS GUI context and freezing the entire Local Router HTTP server (blocking inference, health probes, and UI navigation) while leaving orphaned bash subshells.
Security invariant: secret values MUST NEVER be written to disk, logs, argv, or HTTP responses — native `list` extracts ONLY key names in memory.

## Scope
1. **`bin/pqc-secrets`:**
   - Guard all Python-only commands (`list|rename|verify|migrate|version|gen|sync|set|del|store`) by checking `[ -f "$PY_ENGINE" ]` BEFORE running `pqc_bootstrap env`.
   - For `list` (and `list --json`) when `[ ! -f "$PY_ENGINE" ]` and `native_available`, emit ONLY secret names (never values) directly from `"$NATIVE_BIN" export` using pure POSIX awk/sed — zero `python3`, <50ms.
   - In `pqc_bootstrap()`, avoid invoking `python3` for standard single-quoted `export VAULT_PASSPHRASE='...'` lines emitted by `"$NATIVE_BIN" export` (use pure POSIX awk/sed unquoting, falling back to `python3` only if needed).
2. **`src/index.ts`:**
   - Add `hasExternalPqcPythonEngine(binPath: string): boolean` checking for sibling `../.agents/skills/pqc-secrets/scripts/pqc_secrets.py`.
   - In `listNamesFromStoreDir(dir)`: if `!hasExternalPqcPythonEngine(bin)`, derive sorted secret names in memory via `execPqcBin(['export'], { env: { PQC_CONFIG_DIR: dir }, timeout: 10000 })` (returning ONLY names, never values); otherwise bound `list` to `10000` ms.
   - In `getPqcStatusReport()`: only invoke `execPqcBin(['store', '--json'], { timeout: 8000 })` when `hasExternalPqcPythonEngine(externalBin)` is true; otherwise fall through immediately to the built-in `engineStore` metadata.
   - In `saveKeysToPqcBundle()`: gate `set --stdin` / `list --json` / `del` on `hasExternalPqcPythonEngine(bin)` so packaged macOS Desktop App saves go straight to native `export` + `pack` without 60s stalls.
3. **Tests (`tests/pqc-status-no-python-engine-hang.test.mjs`):**
   - Verify `bin/pqc-secrets store --json` and `bin/pqc-secrets list` from a bundle dir without `pqc_secrets.py` return in `<2s` with zero `python3` hang.
   - Verify `src/index.ts` bounds `list`/`store` timeouts and gates `store --json` / `set --stdin` on `hasExternalPqcPythonEngine`.
4. **Release Bump (`1.2.26` → `1.2.27`):** `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `.github/workflows/desktop-release.yml`.

## Verification Plan
- `npm run build && npm run build:desktop-server`
- `node --test tests/pqc-status-no-python-engine-hang.test.mjs tests/pqc-builtin-vault.test.mjs tests/ui-page-scripts-parse.test.mjs tests/desktop-bundle-smoke.test.mjs`
- `cargo test --manifest-path src-tauri/Cargo.toml`
- Live macOS read-back: `GET /api/pqc/status` completes in `<1s`, `loadedProviders >= 17`, `stores[0].error === null`, `stores[0].secretNames.length >= 20`, 0 orphaned `pqc-secrets` subshells, and live SSE `200 OK` on `local-router/fallback-models`!
