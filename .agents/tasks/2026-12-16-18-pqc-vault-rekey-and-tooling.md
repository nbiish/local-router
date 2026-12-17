# Task: Fix PQC Secrets Bootstrap Gaps, Add `vault rekey` Passphrase Rotation, and Upgrade `pqc-doctor`

- **Date:** 2026-12-16
- **Branch:** `feat/pqc-vault-rekey-and-tooling`
- **Worktree:** `../local-router-pqc-rekey`
- **Plan:** `.agents/plans/2026-12-16-18-pqc-vault-rekey-and-tooling.md`
- **Status:** done

## Threat Model

Protected the post-quantum identity root (`vault.pqc`: ML-KEM-768 + ML-DSA-65 seeds under Argon2id + AES-256-GCM) and encrypted secrets bundle (`secrets.bundle.json`). Eliminated shell `eval` in `pqc_bootstrap()`, enforced fail-closed roundtrip decrypt verification before atomic `0600` replacement (with `0600` backup), preserved exact v1 schema compatibility with the native Rust engine, and never accepted passphrases via argv or printed secret values.

## What Changed

- **`.agents/skills/pqc-secrets/scripts/pqc_secrets.py`**: Added `cmd_vault_rekey` (`vault-rekey [--no-mirror]`) to re-wrap both ML-KEM-768 (64 B) and ML-DSA-65 (32 B) seeds under a fresh 16-byte Argon2id salt (`m=65536 KiB, t=3, p=4`) and fresh 12-byte AES-256-GCM nonces with pinned AADs, fail-closed roundtrip verification, `0600` timestamped backup, atomic replace, and optional `VAULT_PASSPHRASE` bundle mirror sync (or removal with `--no-mirror`).
- **`bin/pqc-secrets`**: Fixed missing `pqc_bootstrap env` calls on `set`, `del`, `store`, `sync`, `pack --merge`, `export --json`, and `vault rekey`; closed stdin (`</dev/null`) inside `pqc_bootstrap()` so `--stdin` payloads are never consumed; replaced shell `eval` with `python3` `shlex.split` parsing; wired post-rekey `vault lock` + `vault audit-verify` + session refresh.
- **`.agents/skills/pqc-secrets/SKILL.md`**: Documented `vault rekey [--no-mirror]`.
- **`src/pqc-key-resolver.ts`**, **`src/index.ts`**, **`bin/pqc-doctor.js`**: Added `classifyAuxiliaryBundleKey()` so Modal proxy aux vars (`MODAL_PROXY_TOKEN_*`, `MODAL_PROXY_ENDPOINT`), `VAULT_PASSPHRASE`, `AINISHCODER_*`, `LOCALROUTER_ACCESS_KEY`, and legacy `PIONEER` alias report cleanly as `AUX`/`EXT` instead of false-positive `UNMAPPED` warnings; fixed macOS/Linux `pqcBin()` selecting `bin/pqc-secrets.cmd` first; added `vault status` + `vault audit-verify` + `MODAL_PROXY_ENDPOINT` readiness hints to `pqc-doctor`.
- **`.agents/skills/pqc-secrets/tests/test_vault_parity.py`**, **`tests/pqc-key-resolver.test.mjs`**: Added sandboxed Rust+Python `vault rekey` parity test and auxiliary-key classification tests.
- **Synced upstream**: Applied the same `pqc-secrets` wrapper, Python engine, `SKILL.md`, and parity test updates into `~/code/ainish-coder/` so the global `PATH` launcher and distributable skill pack match immediately.

## Verification Receipts

- `uv run --script .agents/skills/pqc-secrets/tests/test_vault_parity.py` — **6/6 OK** (including `test_vault_rekey_roundtrip_rust_and_python_plus_no_mirror`: old passphrase fails on Rust + Python; new passphrase unlocks Rust, signs/verifies ML-DSA-65, passes `vault audit-verify`, and roundtrips Python `export`; `--no-mirror` removes mirror cleanly).
- `npm run build && node --test tests/pqc-key-resolver.test.mjs tests/pqc-persist.integration.test.mjs` — **10/10 pass**.
- `bash -n bin/pqc-secrets` and `node scripts/check-english-only.mjs` — **OK**.
- `node bin/pqc-doctor.js --local --strict` — **exit 0** (shows `VAULT`, `AUDIT OK: 36 signed record(s)`, zero false-positive `UNMAPPED` warnings, and `MODAL_PROXY_ENDPOINT` hint).
- `./bin/pqc-secrets store --json` — succeeds with zero interactive prompts.
- `npm run verify:plans` — zero errors/warnings on `.agents/plans/2026-12-16-18-pqc-vault-rekey-and-tooling.md`.

## Deliberately Not Done

- Did not rotate the live `~/.config/pqc-secrets/vault.pqc` passphrase programmatically — the operator sets their chosen passphrase interactively via `pqc-secrets vault rekey`.
- Did not delete stale rotated backup files under `~/.config/pqc-secrets/`.

## Expected First Failure Mode If Wrong

- If `pqc-secrets vault rekey` is invoked after the operator manually runs `vault lock` AND previously deleted `VAULT_PASSPHRASE` from the bundle (`--no-mirror`), it will prompt for `Current vault passphrase:` (fail closed) rather than auto-bootstrapping.
