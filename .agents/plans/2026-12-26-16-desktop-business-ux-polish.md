# Plan: Desktop Pro/Business Account & Trajectories UX Polish (`local-router` v1.2.17)

- **Date (UTC):** 2026-12-26 16:05Z
- **Repo:** `nbiish/local-router`
- **Branch:** `feat/desktop-business-ux-polish` (off `origin/main` @ `2c46736`)

## Threat Model
- **Asset:** Local admin UI integrity (`/config/account`, `/config/trajectories`), zero-XSS safe DOM rendering for team/sub-key labels, zero secret retention in DOM after closing reveal boxes, and fail-closed lease refresh on key mutations.
- **Controls:**
  - Keep strict `textContent` DOM construction in `/config/account` and `escapeHtml` in `/config/trajectories`.
  - Clear both `#acctTeamRevealVal` and `#acctTeamOnboardingVal` when the user clicks "I saved it".
  - Gate page-specific boot initializers in `layout.ts` strictly by target DOM root presence so non-Providers pages never log `TypeError` or issue unnecessary boot requests.

## Scope & Todos
- [x] `src/ui/pages/layout.ts`: gate page-specific boot `safeInit` calls by DOM root presence (`providerSelect`, `catalog`, `fallbackRouteList`/`fallbackRouteSelect`, `systemPromptToggle`, `thinkingProxyToggle`, `waferZdrToggle`, `claudeProxyToggle`); support `?team=&member=` deep-links and clickable team/member filter rows in Team Overview on `/config/trajectories`.
- [x] `src/ui/pages/account.ts`: add quick-jump section nav, parallelize `Promise.allSettled([loadTiedMachines(), loadAccountInferenceKey(), loadAccountTeams()])`, eliminate false "Pair a Pro or Business account" flash during load, add `Rotate Parent Key`, sub-key `Rotate`, expiry selector, table headers, `View traces` deep-link, capitalized OAuth provider, and one-click copyable Employee / Agent Setup Kit.
- [x] `src/ui/pages/trajectories.ts`: link empty Team Overview directly to `/config/account#acctTeamsCard` and note clickable filter rows.
- [x] `tests/team-scoped-subkeys.test.mjs`: add UI parity & DOM-guard regression assertions.
- [x] Bump release manifests to `v1.2.17`, build, test, opsec/gitleaks scan, PR -> 8/8 CI -> merge -> tag `v1.2.17`.
