---
plan_format: ainish/plan/v1
slug: modal-deepseek-v41-flash-1214
date: 2026-12-16
status: done
branch: feat/modal-deepseek-v41-flash-1214
worktree: <local-path>/code-external/local-router-modal-1214
task_record: .agents/tasks/2026-12-16-16-modal-deepseek-v41-flash-1214.md
operator: antigravity
---

# Plan: Update Modal Shared Endpoint to DeepSeek-V4.1-Flash-1214 with Template-Only Release Defaults

## 1. Problem

Local Router currently hardcodes the operator's personal retired Modal deployment (`https://nbiish--ep-deepseek-v4-1-flash-1017-server.us-west.modal.direct/v1` and `deepseek-ai/DeepSeek-V4.1-Flash-1017`) across the built-in `modal-proxy` provider, registry, pricing table, docs, and verification script. The operator has deployed a new Modal shared endpoint for `deepseek-ai/DeepSeek-V4.1-Flash-1214` using `MODAL_PROXY_TOKEN_ID.MODAL_PROXY_TOKEN_SECRET` Bearer auth and `reasoning_effort`, and needs releases to never route third-party users to the operator's personal `nbiish--` host—instead providing the endpoint shape purely as an example/template so each user creates and configures their own unique Modal shared endpoint.

## 2. Anchor Facts

- `src/providers/modal-proxy.ts` hardcodes `https://<your-workspace>--ep-deepseek-v4-1-flash-1214-server.us-west.modal.direct/v1` as fallback `baseUrl` (evaluated once at module load) and `DeepSeek-V4.1-Flash-1017` + `nbiish--ep-...` in fallback `getModels()` — established from `src/providers/modal-proxy.ts`.
- `src/provider-registry.ts`, `src/provider-model-registries.ts`, `src/provider-policy.ts`, `src/provider-pricing.ts`, `docs/caching/modal-proxy.txt`, `docs/usage/modal.txt`, `docs/providers.txt`, `PROVIDER_ENDPOINTS.md`, and `scripts/verify-provider-endpoints.mjs` all reference the retired `1017` model and/or hardcoded `nbiish--` host — established via `rg`.
- `src/index.ts` reads `provider.baseUrl` on every chat/embedding request (`if (!provider || !provider.baseUrl)` fails closed cleanly), resolves `providerBaseUrl(summary)` for generic paths, and maps PQC bundle `MODAL_PROXY_TOKEN_ID` / `MODAL_PROXY_TOKEN_SECRET` only when bare env vars are populated — established from `src/index.ts:1384,4918,5100-5152,6791,7955`.
- Local operator files outside git (`router-settings.json` gitignored, `~/.config/local-router/custom-providers.json`) still carry `modal-nbiish-ep-deepseek-v4-1-flash-1017-server.us-west.modal.direct`, `modal-proxy::GLM-5.3-Flash*`, and retired `modal-glm` — established from `router-settings.json` and `~/.config/local-router/custom-providers.json`.
- `tests/provider-policy-docs.test.mjs`, `tests/provider-policy-matrix.test.mjs`, and `tests/model-context-metadata.test.mjs` enforce 1:1 parity across `PROVIDER_REGISTRY`, `PROVIDER_POLICIES`, `docs/caching/*.txt`, and `docs/providers.txt` — established from those test files.

## 3. Plan

### Goals

- Update `modal-proxy` to target `deepseek-ai/DeepSeek-V4.1-Flash-1214` (1M context, 384k output, tools, vision, reasoning via `reasoning_effort`) with `Authorization: Bearer $MODAL_PROXY_TOKEN_ID.$MODAL_PROXY_TOKEN_SECRET` (or `MODAL_PROXY_API_KEY`).
- Remove every hardcoded `nbiish--` runtime default from shipped code, registries, tests, and release artifacts; ship a non-routable placeholder template URL (`https://<your-workspace>--ep-deepseek-v4-1-flash-1214-server.us-west.modal.direct/v1`) that fails closed until the user configures their own `MODAL_PROXY_ENDPOINT` (or adds a Custom Provider).
- Keep the `modal` built-in row on Modal's generic gateway (`https://inference.us-west.modal.direct/v1`) and clarify the relationship between `modal` and user-owned shared endpoints (`modal-proxy`) in docs and the Providers UI.
- Wire the operator's personal `1214` endpoint locally (outside git), update local `router-settings.json` (`1017` → `1214`), remove retired `modal-glm` from `~/.config/local-router/custom-providers.json`, and run a read-only live probe (`npm run verify:providers -- --provider modal-proxy`).

### Non-goals

- Do not create a new release tag or push to `production` in this task (normal PR to `main` first).
- Do not embed or commit any Modal proxy tokens, API keys, or personal workspace endpoints in git.

### Constraints and invariants

- Fail closed: if `MODAL_PROXY_ENDPOINT` (or `MODAL_PROXY_URL` / `LOCAL_ROUTER_PROVIDER_MODAL_PROXY_BASE_URL` / `LOCALROUTER_MODAL_PROXY_ENDPOINT`) is unset, invalid, non-HTTPS, or still contains a placeholder (`<your-workspace>` / `<` / `>`), `getModalProxyBaseUrl()` returns `""`, `modal-proxy` never sends requests or auth headers, and `providerHasConfiguredKey('modal-proxy')` returns `false`.
- Dynamic runtime resolution: `modal-proxy` `baseUrl` uses a getter so PQC bundle exports loaded after module import take effect immediately without stale init values.
- Maintain 1:1 parity across `PROVIDER_REGISTRY`, `PROVIDER_POLICIES`, `docs/caching/*.txt`, and regenerated `docs/providers.txt`.
- Operator is sole git commit author; no secrets printed or logged.

### Proposed architecture

```
  Shipped Release / Any User                        Operator Local Machine (outside git)
  --------------------------                        ------------------------------------
  PROVIDER_REGISTRY['modal-proxy'].endpoint         PQC bundle / env:
    = https://<your-workspace>--ep-deepseek-          MODAL_PROXY_ENDPOINT=https://nbiish--...1214.../v1
      v4-1-flash-1214-server.us-west.modal.direct/v1  MODAL_PROXY_TOKEN_ID=wk-...
                                                      MODAL_PROXY_TOKEN_SECRET=ws-...
  getModalProxyBaseUrl():
    - unset or placeholder -> "" (fail closed)      getModalProxyBaseUrl() -> live HTTPS /v1 URL
    - valid user HTTPS URL -> normalized /v1 URL    getModels() -> /models + derived hostname fallback
```

### Interfaces and data

- `src/providers/modal-proxy.ts`:
  - Exports `MODAL_PROXY_TEMPLATE_URL`, `MODAL_PROXY_DEFAULT_MODEL`, `isModalProxyPlaceholderUrl(url)`, `getModalProxyBaseUrl()`, `getModalProxyApiKey()`, `default` (`ProxyProvider` with dynamic `get baseUrl()`).
  - Env precedence for base URL: `MODAL_PROXY_ENDPOINT` > `LOCALROUTER_MODAL_PROXY_ENDPOINT` > `LOCAL_ROUTER_PROVIDER_MODAL_PROXY_BASE_URL` > `MODAL_PROXY_URL` > `LOCALROUTER_MODAL_PROXY_URL`.
  - Env precedence for token: (`MODAL_PROXY_TOKEN_ID` or `LOCALROUTER_MODAL_PROXY_TOKEN_ID`) + `.` + (`MODAL_PROXY_TOKEN_SECRET` or `LOCALROUTER_MODAL_PROXY_TOKEN_SECRET`) > `MODAL_PROXY_API_KEY` > `LOCALROUTER_MODAL_PROXY_API_KEY`.
- `src/index.ts`:
  - `providerBaseUrl(summary)` delegates `modal-proxy` to `getModalProxyBaseUrl() || summary.endpoint`.
  - `providerHasConfiguredKey('modal-proxy')` requires `Boolean(getModalProxyBaseUrl())` in addition to a configured key/token pair.
  - PQC bundle sync reads both bare and `LOCALROUTER_`-prefixed `MODAL_PROXY_TOKEN_ID`, `MODAL_PROXY_TOKEN_SECRET`, `MODAL_PROXY_ENDPOINT`, `MODAL_PROXY_URL`, and preserves `MODAL_PROXY_ENDPOINT` during bundle persistence.
- `scripts/verify-provider-endpoints.mjs`:
  - Reads `modal-proxy` `baseUrl` from `MODAL_PROXY_ENDPOINT` / `LOCALROUTER_MODAL_PROXY_ENDPOINT` / `LOCAL_ROUTER_PROVIDER_MODAL_PROXY_BASE_URL` / `MODAL_PROXY_URL` (env or PQC bundle) instead of hardcoding `nbiish--...`; skips honestly with an instructional reason if unset; targets `deepseek-ai/DeepSeek-V4.1-Flash-1214`.

### Files and symbols

- `src/providers/modal-proxy.ts` — template URL constant, placeholder validator, dynamic `baseUrl` getter, `DeepSeek-V4.1-Flash-1214` fallback catalog with dynamic hostname derivation.
- `src/provider-registry.ts` — update `modal-proxy` entry to template URL and self-configured shared-endpoint note; clarify `modal` note.
- `src/provider-model-registries.ts` — update `modal-proxy` to `deepseek-ai/DeepSeek-V4.1-Flash-1214` (remove hardcoded `nbiish--` hostname row).
- `src/provider-policy.ts` — update `modal-proxy` reasoning note to `DeepSeek-V4.1-Flash-1214`.
- `src/provider-pricing.ts` — rename `modal-proxy-deepseek-v4.1-flash-1017` → `modal-proxy-deepseek-v4.1-flash-1214`, remove personal `nbiish--` `sourceUrl` (point to Modal endpoints docs).
- `src/index.ts` — wire `getModalProxyBaseUrl()` in `providerBaseUrl`, `providerHasConfiguredKey`, `modal-proxy` unconfigured error message, and PQC sync/persist support for `MODAL_PROXY_ENDPOINT` + `LOCALROUTER_MODAL_PROXY_TOKEN_*`.
- `src/ui/pages/providers.ts` — add collapsible Modal Shared Endpoint setup guide showing the `DeepSeek-V4.1-Flash-1214` placeholder curl template so users create their own endpoint.
- `scripts/verify-provider-endpoints.mjs` — resolve `modal-proxy` URL from env/bundle (`MODAL_PROXY_ENDPOINT`) and verify `deepseek-ai/DeepSeek-V4.1-Flash-1214`.
- `docs/caching/modal-proxy.txt`, `docs/caching/modal.txt`, `docs/usage/modal.txt`, `PROVIDER_ENDPOINTS.md`, `docs/providers.txt` (via `npm run docs:providers`) — update all docs to `DeepSeek-V4.1-Flash-1214` and placeholder template instructions.
- `tests/modal-proxy.test.mjs` (new), `tests/fallback-config-bundle.test.mjs`, `package.json` — add dedicated unit tests for fail-closed template behavior, URL normalization, dynamic base URL, and token resolution; register in `test:integration`.

### Alternatives considered

| Alternative | Why rejected |
|---|---|
| Keep `nbiish--...` active in git checkouts (`checkoutRoot()`) and strip in packaged builds | Source-install users (`git clone`) would still run inside a checkout and hit the operator's personal endpoint. |
| Remove `modal-proxy` built-in row completely | Breaks existing `modal-proxy` key resolution, `Modal-Session-ID` sticky caching, policy matrix parity, and docs/pricing coverage. |

### Risks and mitigations

| Risk | Mitigation |
|---|---|
| Placeholder URL passed into `fetch()` or `new URL()` | `isModalProxyPlaceholderUrl()` rejects empty/angle-bracket/non-HTTPS values before any `fetch()`, returning `""` so `src/index.ts` fails closed cleanly. |
| Operator's own local machines lose `modal-proxy` until `MODAL_PROXY_ENDPOINT` is stored | Configure `MODAL_PROXY_ENDPOINT` in the operator's local PQC bundle (or local env) and verify via read-only `verify:providers` probe on this machine. |
| Existing tests fail due to `PROVIDER_REGISTRY` / `docs/providers.txt` parity | Regenerate `docs/providers.txt` via `npm run docs:providers` and run full `npm test` + `npm run verify:plans`. |

## 4. Clarifications

### 4.1 Release separation of operator Modal endpoint

- **Question:** How should the release/shipped build separate your personal Modal endpoint from other users?
- **Options:** 1. (Recommended) Never hardcode `nbiish--...` as a live default in shipped code; ship a placeholder template + UI/docs guide (users set `MODAL_PROXY_ENDPOINT` or a custom provider) and configure your personal 1214 URL locally; 2. Default to `nbiish--...1214...` in local git checkouts and switch to template in packaged releases; 3. Remove `modal-proxy` from built-in providers completely.
- **Selected:** Option 1 — Never hardcode `nbiish--...` as a live default in shipped code; ship a placeholder template + UI/docs guide and configure the operator's personal 1214 URL locally.
- **Trade-off accepted:** Each operator machine sets `MODAL_PROXY_ENDPOINT` locally (via PQC bundle or env) rather than inheriting it from git.
- **asked:** operator

### 4.2 Scope of built-in Modal provider rows

- **Question:** Which built-in Modal provider row(s) should change?
- **Options:** 1. (Recommended) Update `modal-proxy` to `DeepSeek-V4.1-Flash-1214` (proxy-token auth + user-supplied endpoint URL) and keep `modal` on Modal's generic gateway (`https://inference.us-west.modal.direct/v1`) with clarified docs; 2. Consolidate/update both `modal` and `modal-proxy`; 3. Update `modal-proxy` only and leave `modal` untouched.
- **Selected:** Option 1 — Update `modal-proxy` to `DeepSeek-V4.1-Flash-1214` and keep `modal` on Modal's generic gateway with clarified docs.
- **Trade-off accepted:** Two Modal rows remain (`modal` for generic gateway + `modal-proxy` for user-owned shared/dedicated endpoints).
- **asked:** operator

### 4.3 Local machine config updates and live probe

- **Question:** Should we also update your local machine config (`router-settings.json` / `custom-providers.json`) and live-probe the new 1214 endpoint?
- **Options:** 1. (Recommended) Update local `router-settings.json` (`1017` → `1214`), configure personal `1214` URL locally, and run a read-only live probe; 2. Repo code and docs only; 3. Repo + live probe without local config edits.
- **Selected:** Option 1 — Update local `router-settings.json` (`1017` → `1214`), configure personal `1214` URL locally, and run a read-only live probe.
- **Trade-off accepted:** Local machine config updates stay outside git and are verified separately from the PR diff.
- **asked:** operator

## 5. Todos

- [x] **T1** Update `src/providers/modal-proxy.ts`, `src/provider-registry.ts`, `src/provider-model-registries.ts`, `src/provider-policy.ts`, `src/provider-pricing.ts`, and `src/index.ts` for `DeepSeek-V4.1-Flash-1214` and fail-closed template-only defaults.
  - from: §3 | done when: zero `nbiish--` live defaults remain in `src/` and `modal-proxy` fails closed when `MODAL_PROXY_ENDPOINT` is unset | verify: `npm run build && rg "nbiish--" src/`
- [x] **T2** Update `src/ui/pages/providers.ts`, `scripts/verify-provider-endpoints.mjs`, `docs/caching/modal-proxy.txt`, `docs/caching/modal.txt`, `docs/usage/modal.txt`, `PROVIDER_ENDPOINTS.md`, and regenerate `docs/providers.txt`.
  - from: §3 | done when: Providers UI and docs provide the `DeepSeek-V4.1-Flash-1214` shared-endpoint setup template with zero personal host hardcoding | verify: `npm run docs:providers && rg "nbiish--" src/ scripts/ docs/ PROVIDER_ENDPOINTS.md`
- [x] **T3** Add `tests/modal-proxy.test.mjs`, clean personal host from `tests/fallback-config-bundle.test.mjs`, register test in `package.json`, and run build, test suite, `verify:plans`, and `validate:model-specs`.
  - from: §3 | done when: new tests pass and no regressions are introduced in `npm test` | verify: `npm test && npm run verify:plans`
- [x] **T4** Configure operator's local `1214` Modal endpoint outside git, update local `router-settings.json` (`1017` → `1214`) and `~/.config/local-router/custom-providers.json` (remove retired `modal-glm`), and run read-only `npm run verify:providers -- --provider modal-proxy`.
  - from: §4.3 | done when: local config is updated and read-only probe receipt is recorded honestly | verify: `node scripts/verify-provider-endpoints.mjs --provider modal-proxy`
- [x] **T5** Write task record, append COMMS and memory records, push branch, open PR to `main`, and verify CI checks.
  - from: §3 | done when: PR is open with green CI and coordination logs are updated | verify: `gh pr view --json url,state,statusCheckRollup`

## 6. Verification

- `npm run build` — compiles cleanly with zero TypeScript errors.
- `npm run docs:providers` — regenerates `docs/providers.txt` cleanly.
- `node --test tests/modal-proxy.test.mjs tests/provider-policy-matrix.test.mjs tests/provider-policy-docs.test.mjs tests/model-context-metadata.test.mjs tests/ui-page-scripts-parse.test.mjs tests/fallback-config-bundle.test.mjs` — all pass.
- `npm test` — passes with no new failures.
- `npm run verify:plans` — zero errors on `.agents/plans/2026-12-16-16-modal-deepseek-v41-flash-1214.md`.
- `rg "nbiish--" src/ scripts/ docs/ tests/ PROVIDER_ENDPOINTS.md` — zero matches (no personal endpoint shipped in code, docs, or tests).
- `node scripts/verify-provider-endpoints.mjs --provider modal-proxy` — honest read-only live probe receipt against the operator's local `1214` endpoint.

## 7. Open Decisions

- None.
