# Plan: Configurable Per-Provider Subscription Limits & Reset Windows

- **Date:** 2027-01-02 (UTC 03)
- **Branch:** `feat/provider-subscription-limits`
- **Status:** done

## Objective

Allow operators to toggle whether any provider has subscription usage limits and configure its usage reset window (`every __ hours`), persisted in `router-settings.json` and wired directly into backend failover cooldown logic (`usage-policy.ts`, `usage-policy-table.ts`, `health-registry.ts`), `/config/providers` UI, and `/config/fallback` status badges.

## Threat Model

We are protecting fallback-chain availability and preventing accidental self-DoS from invalid or unbounded cooldown inputs or prototype pollution.
- Provider slugs are normalized and verified against known built-in/custom providers; reserved object keys (`__proto__`, `constructor`, `prototype`) are rejected.
- `windowHours` is validated and clamped to `[0.25, 720]` (15 minutes to 30 days).
- `enabled` is strictly boolean; invalid payloads fail closed with HTTP 400.
- `router-settings.json` writes remain atomic `0o600` temp-file renames.
- All UI text is HTML-escaped via `escapeHtml()` and listeners bind via DOM attributes.

## Scope

1. `src/usage-policy.ts`: support `operatorConfigured` on `UsagePolicy`; park operator-configured subscription providers for their configured `windowMinutes` on quota/window exhaustion (while keeping published headers Tier 1 and short RPM burst hints Tier 2), and fail gracefully with bounded recovery re-probes (`15m–60m`, capped at `windowMinutes`) if the model is still not ready after the window expires.
2. `src/usage-policy-table.ts`: add `ProviderSubscriptionLimitOverride`, validation/clamping (`0.25h–720h`), runtime override map (`setProviderUsagePolicyOverrides`, `setProviderUsagePolicyOverride`, `getProviderUsagePolicyOverrides`, `effectiveSubscriptionLimitFor`), and override resolution in `usagePolicyFor()`.
3. `src/config-persistence.ts`: add `providerSubscriptionLimits?: Record<string, ProviderSubscriptionLimitOverride>` to `RouterSettings`.
4. `src/index.ts`: load/watch `providerSubscriptionLimits` from `router-settings.json` into `setProviderUsagePolicyOverrides()`, and attach `subscriptionLimit` to `providerConfigs()`.
5. `src/routes/config-api.ts`: add `GET /api/provider-subscription-limits`, `PUT /api/provider-subscription-limits/:provider`, `DELETE /api/provider-subscription-limits/:provider`, and enrich `fallbackChainDetails()` with `subscriptionLimit` + `quarantineReason` / `quarantineUntil`.
6. `src/ui/pages/layout.ts`: render per-provider `Subscription limit` toggle + `every __ h` input on `/config/providers` (auto-save without scroll jump), and render `Sub · Xh` + human-readable cooldown countdown on `/config/fallback`.
7. Regression tests in `tests/usage-policy.test.mjs` and `tests/providers-alphabetical-and-subscriptions.test.mjs`.

## Todos

- [x] Implement `operatorConfigured` window & graceful re-probe logic in `src/usage-policy.ts` and override store in `src/usage-policy-table.ts`
- [x] Persist & watch `providerSubscriptionLimits` in `src/config-persistence.ts` and `src/index.ts`
- [x] Add `/api/provider-subscription-limits` endpoints and enrich `fallbackChainDetails` in `src/routes/config-api.ts`
- [x] Add UI toggles/inputs on `/config/providers` and subscription/countdown badges on `/config/fallback` in `src/ui/pages/layout.ts`
- [x] Add regression tests, build, run OpSec/English/UI parse checks, and open PR
