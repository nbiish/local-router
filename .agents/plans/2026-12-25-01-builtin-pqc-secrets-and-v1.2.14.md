# Plan: Built-In Pure-Node FIPS 203 PQC Secrets Engine, 21-Model Config Persistence, and Release v1.2.14

- **Date:** 2026-12-25
- **Branch:** `feat/builtin-pqc-secrets-v1.2.14`
- **Worktree:** `../local-router-worktrees/feat-builtin-pqc-secrets-v1-2-14`
- **Base:** `origin/main` (after merging PR #81 and PR #82)

## Threat Model (Security-First Posture)

We are protecting customer and operator LLM provider API keys (`LOCALROUTER_*_API_KEY`, `MODAL_PROXY_*`) and user-authored fallback routing configs from plaintext exposure on disk (`.env` files, shell history, backups, cloud sync, accidental git commits, or other local processes) and from silent loss across restarts or app updates. Currently, installations without an external `pqc-secrets` CLI binary fail with `"pqc-secrets binary not found"`, leaving API keys unpersisted across restarts. By embedding a zero-dependency pure-Node NIST FIPS 203 (`ML-KEM-768`) + SP 800-38D (`AES-256-GCM`) + FIPS 202 (`SHA3-256`) double-envelope secrets engine directly into Local Router (and its bundled desktop server `local-router-server.cjs`), every machine encrypts keys at rest (`0600`) with zero plaintext files and byte-for-byte compatibility with `~/.config/pqc-secrets/secrets.bundle.json`. The worst realistic risks are (1) clobbering or downgrading a passphrase-wrapped `vault.pqc` or OS-keychain store, (2) dropping unrelated tools' keys during bundle rewrites, or (3) claiming a save persisted when verification failed. We mitigate all three by inspecting store compatibility before using the built-in engine (delegating `vault.pqc`/keychain/legacy `rust-fips203` stores to external `pqc-secrets` CLI when present, or isolating built-in writes to `~/.config/local-router/pqc-secrets/` when external CLI is absent), read-merge-writing all foreign keys intact, writing timestamped `0600` backups before atomic rename, zeroizing key material in `finally` blocks, and verifying every write by decrypting and reading back from disk before returning success.

## Objectives & Acceptance Criteria

1. **Built-in pure-Node FIPS 203 PQC secrets engine (`src/pqc-builtin-engine.ts`):**
   - Pure Node + `@noble/post-quantum/ml-kem.js` (`ml_kem768`) + `node:crypto` (`AES-256-GCM`, `SHA3-256`), bundled inside both `build/` and `src-tauri/resources/server/local-router-server.cjs`.
   - 100% byte-for-byte compatible with `~/.config/pqc-secrets/` (`machine.kek`, `private.key.enc` with 64-byte FIPS 203 seed `d || z`, `recipient.pub`, and double-envelope `secrets.bundle.json`).
   - Seamlessly interoperates with external `pqc-secrets` CLI (including `vault.pqc` hosts) while working standalone with zero external binary, Python, `uv`, or Rust toolchain on customer machines.
   - Fails closed on tampered ciphertext/nonce/AAD, wrong key, or failed read-back verification.
2. **Server integration & UX (`src/index.ts`, `src/routes/config-api.ts`, `src/ui/pages/providers.ts`, `src/ui/pages/layout.ts`):**
   - `loadPqcSecrets()`, `syncKeysFromPqcBundle()`, `persistPqcSecrets()`, `pqcStatusReport()`, and `pqcResync()` use the built-in FIPS 203 engine automatically for fresh and file-backed stores, and use external `pqc-secrets` CLI for `vault.pqc` / keychain stores (with isolated built-in fallback if external CLI is absent).
   - Never report `"pqc-secrets binary not found"` as a blocker on fresh/customer machines; `/api/pqc/status`, `/api/pqc/custody`, and `/config/providers` clearly display built-in FIPS 203 PQC vault custody and zero-plaintext guarantee.
3. **Built-in CLI (`bin/local-router.js`):**
   - Add `local-router secrets <status|list|set|del|verify|keygen>` operating directly on the built-in PQC store (delegating to external CLI when targeting a `vault.pqc` store).
4. **End-to-end verification & 21-model persistence (`tests/pqc-builtin-vault.test.mjs`):**
   - Prove built-in PQC engine byte-for-byte interop with `pqc_secrets.py` (when `uv` is available).
   - Prove standalone bundled desktop server (`local-router-server.cjs`) with minimal `PATH="/usr/bin:/bin"` and NO external `pqc-secrets` binary persists keys via `POST /api/keys`, writes zero plaintext key bytes anywhere under `HOME`, reloads keys across server restart, removes keys on `DELETE /api/keys/:provider`, and fails closed on bundle tamper.
   - Prove saving, exporting (`/api/config/fallback/export`), re-importing (`/api/config/fallback/import`), and reboot-persisting a 21-step mixed-tier fallback chain (using sanitized template IDs, never personal endpoints) preserves exact authored order across restarts/updates.
5. **Release `v1.2.14`:**
   - Bump version to `1.2.14` across all 5 version files (`package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`).
   - Update `.github/workflows/desktop-release.yml` release body for `v1.2.14`.
   - Pass full local test suite, `opsec:check`, `check-english-only`, and `gitleaks`, merge PR #83 once CI is green, tag & push `v1.2.14`, and monitor release build.

## Todo Checklist

- [x] Implement `src/pqc-builtin-engine.ts` with FIPS 203 ML-KEM-768 + AES-256-GCM double-envelope crypto, atomic backups, zeroization, and read-back verification
- [x] Wire built-in engine into `src/index.ts`, `src/routes/config-api.ts`, `src/ui/pages/providers.ts`, and `src/ui/pages/layout.ts`
- [x] Add `local-router secrets` CLI subcommand in `bin/local-router.js`
- [x] Add `tests/pqc-builtin-vault.test.mjs` (unit + standalone desktop bundle + 21-model export/import/restart + `pqc_secrets.py` interop) and register in `package.json`
- [x] Bump all 5 version files to `1.2.14` and update `.github/workflows/desktop-release.yml`
- [ ] Run full build, desktop bundle, tests, `opsec:check`, `check-english-only`, and `gitleaks`
- [ ] Open PR #83, wait for all CI checks green, merge, clean worktree, tag & push `v1.2.14`
- [ ] Restore operator's local 21-model fallback order and verify live PQC vault status
