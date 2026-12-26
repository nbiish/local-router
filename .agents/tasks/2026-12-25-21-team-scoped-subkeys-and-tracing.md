# Task: Local Router Team / Organization Scoped Sub-Keys & Attribution Tracing

- **Status:** pr_ready
- **Started (UTC):** 2026-12-25T21:37:00Z
- **Updated (UTC):** 2026-12-25T21:44:00Z
- **Branch:** `feat/team-scoped-subkeys`
- **Worktree:** `../local-router-worktrees/feat-team-scoped-subkeys`
- **Plan:** `.agents/plans/2026-12-25-21-team-scoped-subkeys-and-tracing.md`

## Progress Log

- [x] Paired `local-router-dot-com` PR #41 (`feat/team-scoped-api-keys`) open and green (127/127 tests).
- [x] `src/pqc-entitlement.ts` + `src/inbound-auth.ts` cryptographic verification & control-plane client.
- [x] `src/trajectories.ts` + `src/index.ts` + `src/routes/config-api.ts` attribution & team overview rollups.
- [x] `/config/account` & `/config/trajectories` UI updates.
- [x] Full verification (70/70 targeted auth/PQC/trace/UI/team tests, desktop bundle, `opsec:check`, `check-english-only`, `gitleaks`) and PR #85 opened.
