# Plan: Local Router Team / Organization Scoped Sub-Keys & Attribution Tracing

- **Date:** 2026-12-25
- **Branch:** `feat/team-scoped-subkeys`
- **Worktree:** `../local-router-worktrees/feat-team-scoped-subkeys`
- **Base:** `origin/main` (`d56f736`, `v1.2.15`)
- **Paired Control-Plane PR:** `nbiish/local-router-dot-com#41` (`feat/team-scoped-api-keys`)

## Threat Model (Security-First Posture)

We are protecting the customer's Local Router instance and upstream provider API keys when Pro/Business teams distribute individual `lrk_sk_...` employee/agent/machine sub-keys underneath a team/organization `lrk_tm_...` parent key. Threat actors include revoked employees, compromised agent harnesses, and header-spoofing clients attempting to forge team/member trace identity or bypass inbound auth. Mitigations:
1. **Zero header trust:** `inbound-auth.ts` NEVER trusts `x-lr-team-*` or `x-lr-subkey-*` headers for authentication or attribution; identity is derived strictly by timing-safe SHA3-256 hash match against `scopedInferenceKeys[]` embedded in the offline-verified **ML-DSA-65** signed `AppEntitlementLease`.
2. **Fail-closed expiry & tier enforcement:** Expired sub-keys, revoked keys, tampered leases, or Free-tier leases fail closed (`401`/`403`).
3. **Throttled on-demand lease refresh:** If an unrecognized `lrk_tm_`/`lrk_sk_` key arrives on a paired machine, at most 1 lease refresh per 15s is attempted against `POST /api/v1/devices/lease` before refusing `401`, ensuring brand-new sub-keys work immediately without weakening rate/DoS bounds.
4. **PQC-encrypted traces at rest:** Attribution metadata (`teamId`, `teamName`, `teamSlug`, `parentKeyPrefix`, `subKeyId`, `subKeyLabel`, `roleTag`, `keyPrefix`) is stored inside existing machine-bound ML-KEM-768 + AES-256-GCM encrypted `v4` trajectory envelopes (zero plaintext prompts/responses/keys on disk).

## Todo Checklist

- [x] Extend `src/pqc-entitlement.ts` (`ScopedInferenceKeyEntry`, lease status, team/sub-key control-plane client, throttled on-demand lease refresh)
- [x] Extend `src/inbound-auth.ts` (zero-trust `lrk_tm_`/`lrk_sk_` verification, expiry check, loopback attribution, on-demand refresh hook)
- [x] Extend `src/trajectories.ts` & `src/index.ts` (attach verified attribution on chat/embedding/modality trajectories, `?team=`/`?member=` filtering, `analyzeTeamTrajectories()`)
- [x] Wire `/api/account/teams*` & `GET /api/trajectories/teams` in `src/routes/config-api.ts`
- [x] Add Team/Org Scoped Sub-Keys UI in `/config/account` and Team/Member Overview & filters in `/config/trajectories`
- [x] Add `tests/team-scoped-subkeys.test.mjs`, verify full build + `npm test` + `opsec:check` + `gitleaks`, and open PR
