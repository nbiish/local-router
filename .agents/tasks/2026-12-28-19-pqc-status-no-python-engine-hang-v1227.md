# Task: Eliminate macOS /api/pqc/status 90-Second Freeze (v1.2.27)

- **Branch:** `fix/pqc-status-no-python-engine-hang-v1227`
- **Plan:** `.agents/plans/2026-12-28-19-pqc-status-no-python-engine-hang-v1227.md`
- **Status:** Verified locally; opening PR #97
- **Scope:** `bin/pqc-secrets`, `src/index.ts`, `tests/pqc-status-no-python-engine-hang.test.mjs`, version bump to `1.2.27`.

## Local Verification
- `bash -n bin/pqc-secrets` — passed.
- `npm run build && npm run build:desktop-server` — passed (`local-router-server.cjs` 2.98 MB, v1.2.27 + 3 bundled PQC helpers).
- `node --test tests/pqc-status-no-python-engine-hang.test.mjs tests/pqc-builtin-vault.test.mjs tests/ui-page-scripts-parse.test.mjs tests/desktop-bundle-smoke.test.mjs tests/app-update-ui.test.mjs` — **24/24 passed** (fast-fail without Python engine verified in `29.9ms`).
