# Task: Configurable Per-Provider Subscription Limits & Reset Windows

- **Date:** 2027-01-02 (UTC 03)
- **Plan:** `.agents/plans/2027-01-02-03-provider-subscription-limits.md`
- **Branch:** `feat/provider-subscription-limits`
- **Worktree:** `../local-router-wt-sub-limits`
- **Status:** done

## Verification

- `npm run build` (`tsc`): PASS
- `npm run build:desktop-server`: PASS (`local-router-server.cjs`, 3.23 MB)
- `node --test` across `usage-policy`, `providers-alphabetical-and-subscriptions`, `ui-page-scripts-parse`, `health-registry`, `fallback-degraded-tier2.integration`, `desktop-bundle-smoke`: 52/52 PASS
- `npm run opsec:check`: PASS (0 active findings)
- `node scripts/check-english-only.mjs`: OK
