# Task: Built-In PQC Secrets Engine & Release v1.2.14

- **Status:** verifying
- **Started (UTC):** 2026-12-25T01:23:00Z
- **Branch:** `feat/builtin-pqc-secrets-v1.2.14`
- **Worktree:** `../local-router-worktrees/feat-builtin-pqc-secrets-v1-2-14`
- **Plan:** `.agents/plans/2026-12-25-01-builtin-pqc-secrets-and-v1.2.14.md`

## Progress Log

- [x] Merged PR #81 (`e04db81`) and PR #82 (`01d53d2`) with all CI checks green.
- [x] Verified byte-for-byte FIPS 203 ML-KEM-768 interop between `@noble/post-quantum/ml-kem.js` and `pqc_secrets.py` (`pyca/cryptography`).
- [x] Implemented `src/pqc-builtin-engine.ts` and integrated into `src/index.ts`, `src/routes/config-api.ts`, `src/ui/pages/providers.ts`, `src/ui/pages/layout.ts`, and `bin/local-router.js` (`local-router secrets`).
- [x] Added `tests/pqc-builtin-vault.test.mjs` covering FIPS 203 crypto, tamper fail-closed, `vault.pqc` non-interference, `pqc_secrets.py` byte-for-byte interop, CLI `local-router secrets`, standalone desktop bundle (`local-router-server.cjs`) under minimal `PATH` with zero external binary, and 21-model fallback chain save/export/import/restart preservation.
- [x] Bumped all 5 version files (`package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`) to `1.2.14` and updated `.github/workflows/desktop-release.yml`.
- [ ] Pass final verification (`npm test`, `opsec:check`, `check-english-only`, `gitleaks`), open & merge PR #83, tag `v1.2.14`, and restore live 21-model local config.
