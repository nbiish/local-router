# Plan: GUI Clarity, Conciseness & Button/Setting Overhaul (v1.2.26)

- **Date (UTC):** `2026-12-28-19`
- **Branch:** `refactor/gui-clarity-and-ux-polish-v1226`
- **Base:** `origin/main` (`ec8bd44`)
- **Source Audit:** `.agents/suggestions/2026-12-28-05-gui-clarity-and-ux-improvements.md`

## Threat Model
This refactor modifies only the local configuration UI (`src/ui/pages/*.ts`) and version metadata (`1.2.25` → `1.2.26`). No PQC cryptography, secret custody, auth enforcement, or inference routing logic changes. Main risks: (1) breaking an inline `<script>` via template-literal escaping or missing DOM ID, (2) losing an existing user workflow (e.g. tunnel token entry or custom model editor) while deduplicating cards, or (3) regressing existing UI integration tests. We mitigate all three by preserving all DOM IDs and API endpoints, moving the tunnel token disclosure cleanly to `Account & Machines` before removing the duplicate bridge card from `Agents`, and running the full UI + integration test suite plus `cargo test`.

## Scope
1. **Cross-App Shell (`src/ui/pages/layout.ts`):**
   - Replace `#message` top-of-page scroll-jumping banner with a fixed bottom-right floating toast (with dismiss button & auto-dismiss) — remove `window.scrollTo({ top: 0 })`.
   - Group the 7 sidebar nav links into **Routing** (`Providers & Models`, `Fallback Routes`, `Trajectories`), **Integrations** (`Agents`, `Prompt & Thinking`, `Account & Machines`), and **Guides** (`Token Efficiency`).
   - Show Local Router's own live version + port in the sidebar header (`#ollamaVersionBadge` shows `v1.2.26 · :11434` with Ollama compatibility in `title` tooltip), and label the sidebar support link (`♥ Support`).
   - Add human-readable health badges (`Unresponsive`, `Always Skipped`, `Error Spike`, `Not Scheduled`) with tooltips in `trajectories` client code; add `Balanced` option to `#themeSelect`; align Wafer ZDR status text across all 3 eligible models.
2. **`Providers & Models` (`src/ui/pages/providers.ts`):**
   - Remove the duplicate `.theme-panel` slider at the top of Card 1 so PQC API key configuration is immediately above the fold.
   - Collapse the "Manual Model Override Editor" (6 inputs + checkboxes + Selected Provider Models list) inside a `<details id="manualModelManagerDetails">` drawer (auto-opened when clicking `Edit`), keeping all existing element IDs intact.
   - Replace *"Curation"* jargon with **"Served Models"** / **"Model Presets"**, clarify `Reload Vault Keys` vs `Fetch Live Upstream Models`, clarify `Hide unconfigured providers from served model lists`, and change `Save Curation` to secondary `Force Sync Selection`.
3. **`Fallback Routes` (`src/ui/pages/fallback.ts`):**
   - Deduplicate the 3 repeated "system safety net" explanations into one crisp callout and collapse the redundant "How routing works" prose.
   - Collapse the raw multiline textarea behind `<details><summary>Advanced: Edit chain as plain text</summary></details>`.
   - Add an inline readiness chip legend (`Ready` · `No Key` · `Disabled` · `Quarantined`) above `#fallbackCandidateList`.
   - Add clear tooltips on `Sync Now` and move `Push Local` / `Pull Latest` behind a compact `Manual sync overrides` disclosure (auto-expanded on split-brain warning).
4. **`Agents` (`src/ui/pages/agents.ts`):**
   - Remove the duplicate `Remote Bridge & Cloudflared` card and replace it with a compact 1-line status banner linking to `/config/account#acctConnectionsCard`.
   - Fix stale copy: update "two agent harnesses" → all 4 managed harnesses (`Claude Code`, `Codex CLI`, `Hermes Agent`, `pi CLI`) and make the System-Wide Interception Hook copy cross-platform (macOS, Linux/WSL, Windows).
   - Remove duplicate per-harness `Test ... Endpoint` buttons (use `Verify` in the top Readiness table) and note auto-save on model slot selectors; remove the redundant static bottom `Agent Ecosystem & CLI Shims` card.
5. **`Account & Machines` (`src/ui/pages/account.ts`):**
   - Add a concise 3-row **"Which key should I use?"** guide (`localhost` no key vs personal `lrk_...` vs team/employee/agent `lrk_sk_...`).
   - Move raw PQC binding / machine / app / signer hashes into a collapsible `<details><summary>Cryptographic binding &amp; lease details</summary></details>`.
   - Move the `Configure Named Cloudflare Tunnel Token (0600)` disclosure + `Show Key` toggle into `#acctConnectionsCard` (so nothing is lost from `Agents`), and clarify machine fallback key vs `lrk_`.
   - Fold the repetitive `Built-In PQC Secrets & Device Custody` summary into a compact section inside the top summary / custody disclosure.
6. **`Trajectories` (`src/ui/pages/trajectories.ts`):**
   - Collapse `Where the log lives (PQC-encrypted at rest)` into a `<details>` toggle so `Chain health`, `Team Overview`, and `Recent trajectories` sit immediately above the fold.
   - Split filters and export/clear actions into distinct rows, style `Clear log` with danger semantics (`.button-danger`), and use plain-English flag descriptions matching the rendered badges.
7. **`Prompt & Thinking` (`src/ui/pages/thinking.ts`):**
   - Clarify `minimal` vs `low` descriptions, clarify `Wafer-ZDR` copy (`Zero Data Retention` / `Wafer-ZDR: required`) consistently across all 3 models, and make `#providerThinkingGrid` responsive (`repeat(auto-fit, minmax(220px, 1fr))`).
8. **`Token Efficiency` (`src/ui/pages/efficiency.ts`):**
   - Keep all 3 tools and test-verified headings/commands intact, add missing `Copy` buttons to the 3 RTK hook snippets for parity, and tighten the intro banner.
9. **Version Bump (`1.2.25` → `1.2.26`):**
   - `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `.github/workflows/desktop-release.yml`.

## Verification Plan
- `npm run build && npm run build:desktop-server`
- `node --test tests/ui-page-scripts-parse.test.mjs tests/app-update-ui.test.mjs tests/token-efficiency-page.test.mjs tests/modal-proxy.test.mjs tests/providers-cross-search.integration.test.mjs tests/ollama-version-config-ui.test.mjs tests/agent-harness.integration.test.mjs tests/team-scoped-subkeys.test.mjs tests/fallback-cloud-sync.test.mjs tests/desktop-bundle-smoke.test.mjs tests/tauri-dnd-config.test.mjs`
- `cargo test --manifest-path src-tauri/Cargo.toml && cargo check --manifest-path src-tauri/Cargo.toml --all-targets`
- Full GitHub Actions CI + `Desktop App Release` `v1.2.26` + live install & verification on macOS and Windows/WSL.
