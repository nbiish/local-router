---
plan_format: ainish/plan/v1
slug: pqc-vault-rekey-and-tooling
date: 2026-12-16
status: done
branch: feat/pqc-vault-rekey-and-tooling
worktree: ../local-router-pqc-rekey
task_record: .agents/tasks/2026-12-16-18-pqc-vault-rekey-and-tooling.md
operator: antigravity
---

# Plan: Fix PQC Secrets Bootstrap Gaps, Add `vault rekey` Passphrase Rotation, and Upgrade `pqc-doctor`

## 1. Problem

Running `pqc-secrets set MODAL_PROXY_ENDPOINT ...` failed with `ERROR: vault unwrap failed (wrong passphrase or tampered vault)` even though the vault (`vault.pqc`) and encrypted bundle (`secrets.bundle.json`) are intact and readable. Investigation revealed three compounding tooling defects: (1) `bin/pqc-secrets` omitted `pqc_bootstrap env` for `set`, `del`, `store`, and `pack --merge` (and used shell `eval` inside `pqc_bootstrap`), forcing interactive prompts even when the vault session was unlocked; (2) there is no `vault rekey` command to rotate the vault passphrase while preserving ML-KEM-768 + ML-DSA-65 identity seeds, secrets, and the signed audit chain; and (3) `bin/pqc-doctor.js` + `src/pqc-key-resolver.ts` misclassified Modal proxy aux keys, `VAULT_PASSPHRASE`, `AINISHCODER_*`, and legacy aliases as `UNMAPPED`.

## 2. Anchor Facts

- Live `vault.pqc` is healthy: `ML-KEM-768 + ML-DSA-65`, `argon2id m=65536KiB t=3 p=4`, `audit-verify OK: 36 signed record(s), 9 legacy line(s)`, `session: unlocked` — established via `./bin/pqc-secrets vault status` and `./bin/pqc-secrets vault audit-verify`.
- `vault.pqc` top-level JSON schema keys are strictly `version, alg, sig_alg, engine, created_utc, kdf, identity, kem_seed, dsa_seed`, with AADs `pqc-secrets:vault:v1:kem-seed` (64 B) and `pqc-secrets:vault:v1:dsa-seed` (32 B), 16 B salt, 12 B AES-256-GCM nonces — established from `vault.pqc` header schema inspection and `pqc_secrets.py`.
- `bin/pqc-secrets` lines 280–287 call `pqc_bootstrap env` only for `list|verify|rename` and non-stdin `sync`, omitting `set`, `del`, `store`, and `pack --merge`, and parse `VAULT_PASSPHRASE` with shell `eval` — established from `bin/pqc-secrets`.
- `which -a pqc-secrets` resolves `ainish-coder/bin/pqc-secrets` before `~/.local/bin/pqc-secrets` (which symlinks to `local-router/bin/pqc-secrets`), and both share identical Python engine code — established via `which -a`, `ls -la`, and `diff`.
- `node bin/pqc-doctor.js` currently reports 6 false-positive `UNMAPPED` warnings (`MODAL_PROXY_TOKEN_ID`, `MODAL_PROXY_TOKEN_SECRET`, `VAULT_PASSPHRASE`, `AINISHCODER_*`, `LOCALROUTER_PIONEER_API_KEY`) and suggests the wrong key name for Modal proxy tokens — established from `node bin/pqc-doctor.js`.

## 3. Plan

### Goals

- Add `pqc-secrets vault rekey [--no-mirror]` in `pqc_secrets.py` + `bin/pqc-secrets` to re-wrap both existing ML-KEM-768 and ML-DSA-65 seeds under a fresh Argon2id salt and operator-chosen passphrase with fail-closed roundtrip verification and `0600` backup — preserving identity fingerprints, all secrets, and the signed audit chain, and updating (or with `--no-mirror` removing) the `VAULT_PASSPHRASE` bundle mirror.
- Fix `bin/pqc-secrets` so `set`, `del`, `store`, `pack --merge`, `sync`, and `vault rekey` all run `pqc_bootstrap env` with `< /dev/null` stdin isolation, and eliminate shell `eval` from `pqc_bootstrap()`.
- Upgrade `src/pqc-key-resolver.ts`, `src/index.ts` (`/api/pqc/status`), and `bin/pqc-doctor.js` to classify auxiliary/external/legacy bundle keys accurately and report vault health (`vault status` + `vault audit-verify`) and Modal endpoint readiness.
- Verify `vault rekey` end-to-end across BOTH Rust (`bin/pqc-secrets.darwin-arm64`) and Python (`pqc_secrets.py`) in an isolated sandbox test in `.agents/skills/pqc-secrets/tests/test_vault_parity.py`.
- Sync the fixed launcher/engine to the global PATH launcher so bare `pqc-secrets` immediately works for the operator's interactive `pqc-secrets vault rekey` and `pqc-secrets set MODAL_PROXY_ENDPOINT=...`.

### Non-goals

- Do not invent or set the operator's new vault passphrase programmatically — the operator enters it interactively in their own terminal via `pqc-secrets vault rekey`.
- Do not delete existing rotated backups under `~/.config/pqc-secrets/` (operator chose not to touch backup cleanup in this pass).

### Constraints and invariants

- **Exact `vault.pqc` schema preservation:** do not add unknown JSON keys so Rust `serde` deserialization remains 100% compatible.
- **Fail closed:** verify decrypted KEM (64 B) and DSA (32 B) seeds match byte-for-byte after re-wrapping with the new passphrase before atomically replacing `vault.pqc` (mode `0600`, backup `vault.pqc.bak.<UTC>` mode `0600`).
- **No passphrases in argv, logs, or shell `eval`.**
- **Operator is sole git commit author.**

### Proposed architecture

```
  pqc-secrets vault rekey [--no-mirror]
    1. bin/pqc-secrets: pqc_bootstrap env (no eval, stdin </dev/null) -> PQC_VAULT_PASSPHRASE
    2. pqc_secrets.py vault-rekey:
       - unwrap kem_seed (64B) + dsa_seed (32B) with old KEK
       - prompt new passphrase + confirm (or PQC_VAULT_NEW_PASSPHRASE in tests)
       - Argon2id(new_passphrase, fresh 16B salt, m=64MiB, t=3, p=4) -> new KEK
       - AES-256-GCM re-wrap kem_seed + dsa_seed (fresh 12B nonces, pinned AADs)
       - roundtrip decrypt verify (new_kem == old_kem && new_dsa == old_dsa)
       - 0600 backup + atomic 0600 replace vault.pqc
       - sync or remove VAULT_PASSPHRASE in secrets.bundle.json
    3. bin/pqc-secrets: native vault lock + audit-verify + re-unlock session
```

### Interfaces and data

- `pqc-secrets vault rekey [--no-mirror]` — interactive passphrase rotation (test env: `PQC_VAULT_NEW_PASSPHRASE`).
- `src/pqc-key-resolver.ts`: `classifyAuxiliaryBundleKey(fullName)` returning `{ kind, target, note } | null`.
- `bin/pqc-doctor.js`: adds `AUX` / `EXT` classification, vault status + `audit-verify` summary, and `MODAL_PROXY_ENDPOINT` readiness hint.

### Files and symbols

- `.agents/skills/pqc-secrets/scripts/pqc_secrets.py` — `VAULT_DSA_SEED_AAD`, `DSA_SEED_LEN`, `_vault_unwrap_both_seeds()`, `cmd_vault_rekey()`, CLI dispatch for `vault-rekey`.
- `bin/pqc-secrets` — eval-free `pqc_bootstrap()` with `< /dev/null`, bootstrap coverage for `set|del|store|sync|pack --merge|vault rekey`, post-rekey `vault lock` + `audit-verify` + session refresh.
- `src/pqc-key-resolver.ts` — `classifyAuxiliaryBundleKey()`.
- `src/index.ts` — surface auxiliary classifications in `pqcStatusReport()`.
- `bin/pqc-doctor.js` — render `AUX`/`EXT` entries cleanly + vault status/audit-verify + Modal endpoint check.
- `.agents/skills/pqc-secrets/tests/test_vault_parity.py` — sandboxed Rust+Python `vault rekey` roundtrip test (old passphrase rejected, new passphrase accepted by both engines, identity/audit/secrets preserved, `--no-mirror` verified).
- `tests/pqc-key-resolver.test.mjs` — tests for `classifyAuxiliaryBundleKey()`.

### Alternatives considered

| Alternative | Why rejected |
|---|---|
| `vault init` fresh vault + re-pack all secrets | Destroys existing ML-DSA-65 signing identity and breaks verification of the existing 36-record signed `audit.log` chain. |
| Keep shell `eval` in `pqc_bootstrap` | Violates `ainish-security` §1 (never interpolate untrusted or decrypted text into an interpreter). |

### Risks and mitigations

| Risk | Mitigation |
|---|---|
| Rust binary rejects Python-rewritten `vault.pqc` | Keep exact schema keys/AADs/KDF params and prove Rust `vault unlock --no-cache` + `vault sign` + `vault audit-verify` + `export` pass in sandboxed `test_vault_parity.py`. |
| Partial write corrupts `vault.pqc` | Mandatory roundtrip decrypt check before writing, `0600` timestamped backup, and atomic temp-file + `os.replace`. |

## 4. Clarifications

### 4.1 Post-rekey unlock policy

- **Question:** After you set your new vault passphrase with `pqc-secrets vault rekey`, how should vault unlocking work on this machine?
- **Options:** 1. (Recommended) Keep prompt-free bootstrap (update `VAULT_PASSPHRASE` mirror in bundle, with `--no-mirror` opt-out); 2. Strict passphrase-only mode.
- **Selected:** Option 1 — Keep prompt-free bootstrap by default with `--no-mirror` opt-out.
- **Trade-off accepted:** Keychain-protected bundle mirror stays enabled unless `--no-mirror` is passed.
- **asked:** operator

### 4.2 Scope of tooling updates

- **Question:** Which surfaces should we update as part of this vault & tooling reconfiguration?
- **Options:** 1. (Recommended) Fix `local-router` via PR + refresh global PATH launcher so bare `pqc-secrets` works immediately, then guide interactive `vault rekey`; 2. `local-router` repo only; 3. Repo + PATH launcher + stale backup cleanup.
- **Selected:** Option 1 — Fix `local-router` via PR + refresh global PATH launcher, leave stale backups untouched, and guide operator to run `pqc-secrets vault rekey`.
- **Trade-off accepted:** Stale August backups in `~/.config/pqc-secrets/` stay untouched until operator opts in.
- **asked:** operator

## 5. Todos

- [x] **T1** Implement `cmd_vault_rekey` in `.agents/skills/pqc-secrets/scripts/pqc_secrets.py` and harden `bin/pqc-secrets` (eval-free bootstrap, `set`/`del`/`store`/`pack --merge`/`vault rekey` coverage, `< /dev/null` stdin safety).
  - from: §3 | done when: `bin/pqc-secrets` passes shell syntax check and `pqc_secrets.py` supports `vault-rekey [--no-mirror]` | verify: `bash -n bin/pqc-secrets`
- [x] **T2** Upgrade `src/pqc-key-resolver.ts`, `src/index.ts`, and `bin/pqc-doctor.js` with `classifyAuxiliaryBundleKey()` and vault/Modal readiness checks.
  - from: §3 | done when: `npm run build` succeeds and `node bin/pqc-doctor.js --local` reports zero false-positive `UNMAPPED` keys | verify: `npm run build && node bin/pqc-doctor.js --local`
- [x] **T3** Add sandboxed Rust+Python `vault rekey` tests in `test_vault_parity.py` and resolver tests in `tests/pqc-key-resolver.test.mjs` and run all verification gates.
  - from: §3 | done when: sandboxed vault rekey test proves Rust+Python parity and `npm run build` + tests + `verify:plans` pass | verify: `uv run --script .agents/skills/pqc-secrets/tests/test_vault_parity.py && node --test tests/pqc-key-resolver.test.mjs`
- [x] **T4** Commit, push PR to `main`, verify green CI, and sync updated `pqc-secrets` wrapper/engine to the global PATH launcher so the operator can run `pqc-secrets vault rekey` immediately.
  - from: §4.2 | done when: PR CI is green and bare `pqc-secrets vault rekey --help` + `pqc-secrets store --json` work without prompting | verify: `gh pr checks`

## 6. Verification

- `bash -n bin/pqc-secrets` — zero syntax errors.
- `uv run --script .agents/skills/pqc-secrets/tests/test_vault_parity.py` — all sandboxed Rust+Python vault & `vault rekey` tests pass.
- `npm run build && node --test tests/pqc-key-resolver.test.mjs tests/pqc-persist.integration.test.mjs` — all pass.
- `node bin/pqc-doctor.js --local` — reports zero false-positive `UNMAPPED` warnings and displays vault status + `audit-verify` health.
- `npm run verify:plans` — zero errors/warnings on this plan.
- GitHub Actions CI — green on the PR.

## 7. Open Decisions

- None.
