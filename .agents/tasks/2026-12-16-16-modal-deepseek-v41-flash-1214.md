# Task: Update Modal Shared Endpoint to DeepSeek-V4.1-Flash-1214 with Template-Only Release Defaults

- **Date:** 2026-12-16
- **Branch:** `feat/modal-deepseek-v41-flash-1214`
- **Worktree:** `<local-path>/code-external/local-router-modal-1214`
- **Plan:** `.agents/plans/2026-12-16-16-modal-deepseek-v41-flash-1214.md`
- **Status:** done

## Threat Model

Protected the operator's personal Modal workspace endpoint and Modal proxy token pair (`MODAL_PROXY_TOKEN_ID`/`MODAL_PROXY_TOKEN_SECRET`) from cross-user exposure or routing in public releases, while preventing credential leakage into git, logs, upstream error echoes, or UI responses. Mitigated by removing all hardcoded personal `nbiish--` URLs from shipped defaults, failing closed on empty/placeholder URLs before any `fetch` or header dispatch, keeping credentials in memory via `pqc-secrets`, and redacting resolved secrets in probe diagnostics.

## What Changed

- **`src/providers/modal-proxy.ts`**: Replaced hardcoded personal `nbiish--1017` fallback with non-routable template constant `MODAL_PROXY_TEMPLATE_URL` (`https://<your-workspace>--ep-deepseek-v4-1-flash-1214-server.us-west.modal.direct/v1`), `MODAL_PROXY_DEFAULT_MODEL` (`deepseek-ai/DeepSeek-V4.1-Flash-1214`), `isModalProxyPlaceholderUrl()`, dynamic `get baseUrl()` getter (fails closed with `""` when unconfigured or placeholder), dynamic `LOCALROUTER_`-prefixed token resolution, and dynamic hostname alias derivation from the user's configured `baseUrl`.
- **`src/provider-registry.ts`**, **`src/provider-model-registries.ts`**, **`src/provider-policy.ts`**, **`src/provider-pricing.ts`**: Updated `modal-proxy` to `DeepSeek-V4.1-Flash-1214` with template-only release metadata and zero personal workspace hostnames; clarified `modal` gateway note.
- **`src/index.ts`**: Wired `getModalProxyBaseUrl()` into `providerBaseUrl()` and `providerHasConfiguredKey('modal-proxy')` (requires both a real endpoint URL and token), added `MODAL_PROXY_ENDPOINT` / `MODAL_PROXY_URL` / `LOCALROUTER_MODAL_PROXY_TOKEN_*` support in PQC sync and persist paths, and surfaced actionable unconfigured messages when `modal-proxy` has no endpoint set.
- **`src/ui/pages/providers.ts`**: Added a collapsible **Modal Shared Endpoint template (create your own endpoint)** guide showing the `DeepSeek-V4.1-Flash-1214` placeholder curl example (`reasoning_effort: "high"`, `Authorization: Bearer $MODAL_PROXY_TOKEN_ID.$MODAL_PROXY_TOKEN_SECRET`) and both Local Router setup paths (`MODAL_PROXY_ENDPOINT` or `+ Add custom provider`).
- **`scripts/verify-provider-endpoints.mjs`**: Updated `modal-proxy` to resolve `MODAL_PROXY_ENDPOINT` from env/PQC bundle (skipping honestly when unset) and target `deepseek-ai/DeepSeek-V4.1-Flash-1214`; updated `modal` to prefer a live listed workspace endpoint from `GET /v1/models` (favoring `1214`) rather than retired `moonshotai/Kimi-K3`.
- **`scripts/generate-providers-doc.mts`**, **`docs/caching/modal-proxy.txt`**, **`docs/caching/modal.txt`**, **`docs/usage/modal.txt`**, **`PROVIDER_ENDPOINTS.md`**, **`docs/providers.txt`**: Updated all docs to `DeepSeek-V4.1-Flash-1214` and template-only release instructions; filtered placeholder `<...>` URLs from generated `Sources:` lines.
- **`tests/modal-proxy.test.mjs`** (new), **`tests/fallback-config-bundle.test.mjs`**, **`package.json`**: Added unit tests for fail-closed template behavior, dynamic URL/token resolution, and zero personal host leakage across registry/catalog/UI; registered in `test:integration`.
- **Local machine config (outside git)**: Updated gitignored `router-settings.json` (`1017` → `1214` fallback step + curation) and removed retired `modal-glm` from `~/.config/local-router/custom-providers.json`.

## Verification Receipts

- `npm run build` — clean (`tsc` exit 0).
- `npm run docs:providers` — regenerated `docs/providers.txt` cleanly.
- `node --test tests/modal-proxy.test.mjs tests/provider-policy-matrix.test.mjs tests/provider-policy-docs.test.mjs tests/model-context-metadata.test.mjs tests/ui-page-scripts-parse.test.mjs tests/fallback-config-bundle.test.mjs tests/pqc-key-resolver.test.mjs tests/usage-policy.test.mjs` — **82/82 pass**.
- `npm test` — **520 pass, 13 skipped, 3 pre-existing host-state failures** (`detectLocalCursorSession` on host Cursor DB token format; 2 `inbound-auth.test.mjs` cases reading host expired PQC lease, verified **15/15 pass** under isolated `LOCAL_ROUTER_CONFIG_DIR`).
- `npm run validate:model-specs` — 90 errors (exact baseline; zero Modal errors).
- `rg "nbiish--" src/ scripts/ docs/ PROVIDER_ENDPOINTS.md` — **zero matches** (only negative assertions in `tests/modal-proxy.test.mjs`).
- Live read-only probes (2026-12-16):
  - `node scripts/verify-provider-endpoints.mjs --provider modal` — `GET /v1/models` **HTTP 200 (2 listed: `1017` and `1214` workspace endpoints)**; `POST /v1/chat/completions` on `1214` returned **HTTP 429** (`Plan credits cannot be applied to shared endpoint usage. Add a payment method or increase your spend limit`).
  - `MODAL_PROXY_ENDPOINT="https://<your-workspace>--ep-deepseek-v4-1-flash-1214-server.us-west.modal.direct/v1" node scripts/verify-provider-endpoints.mjs --provider modal-proxy` — host is live and reachable; returned **HTTP 401** (`Webhook token not found: [redacted]`) against the vault's old `wk-`/`ws-` token pair.

## Deliberately Not Done / Operator Follow-up

- Did not write `MODAL_PROXY_ENDPOINT` or rotated `MODAL_PROXY_TOKEN_ID`/`MODAL_PROXY_TOKEN_SECRET` into the local PQC vault because `pqc-secrets set` requires the operator's interactive vault passphrase (never bypassed). Operator action: unlock the vault and store `MODAL_PROXY_ENDPOINT` + valid `wk-`/`ws-` tokens, and enable a payment method/spend limit on Modal for shared endpoint usage.
- Did not cut a new release tag or push to `production` (PR to `main` only).

## Expected First Failure Mode If Wrong

- If a user sets `MODAL_PROXY_ENDPOINT` without `/v1` (e.g. bare host) or passes a stale `wk-`/`ws-` pair alongside a valid `MODAL_PROXY_API_KEY`, `modal-proxy` requests will 404 or 401 (documented in `docs/usage/modal.txt`).
