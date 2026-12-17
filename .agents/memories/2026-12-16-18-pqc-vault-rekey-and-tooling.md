# Memory — 2026-12-16 (PQC Vault Rekey & Tooling Hardening)

- Root cause of `pqc-secrets set` failing with `vault unwrap failed`: `bin/pqc-secrets` omitted `pqc_bootstrap env` for `set`, `del`, `store`, and `pack --merge`, causing interactive prompts that bypassed the working `VAULT_PASSPHRASE` keychain-wrapped bundle mirror. Fixed in both `local-router` and `ainish-coder` (also removed shell `eval` from `pqc_bootstrap()` and closed stdin `</dev/null`).
- `pqc-secrets vault rekey [--no-mirror]` rotates the Argon2id passphrase wrapper on `vault.pqc` while preserving ML-KEM-768 + ML-DSA-65 identity seeds, all bundle secrets, and the signed audit chain, with mandatory roundtrip verification and `0600` backup.
- `bin/pqc-doctor.js` fixed platform detection in `pqcBin()` (was picking `.cmd` on POSIX), classifies auxiliary/external bundle keys cleanly via `classifyAuxiliaryBundleKey()`, and reports `vault status`, `vault audit-verify`, and `MODAL_PROXY_ENDPOINT` readiness.
