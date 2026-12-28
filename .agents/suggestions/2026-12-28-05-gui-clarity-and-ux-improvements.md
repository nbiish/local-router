# Suggestion: GUI Clarity, Conciseness & Button/Setting UX Audit

- **Date (UTC):** `2026-12-28-05`
- **Source:** Full audit of all 8 UI templates in `src/ui/pages/` (`layout.ts`, `providers.ts`, `fallback.ts`, `agents.ts`, `account.ts`, `thinking.ts`, `trajectories.ts`, `efficiency.ts`) during removal of the unused `Prestige Companion — Packet` widget.
- **Goal:** Reduce visual bloat, eliminate duplicated controls, clarify developer jargon, and make every setting and button self-explanatory at a glance.

---

## Priority 1 — High-Impact Duplication & Layout Bloat

### 1. Remove Duplicate Remote Bridge & Cloudflared Card (`agents.ts` vs `account.ts`)
- **Where:** `src/ui/pages/agents.ts` (`Remote Bridge & Cloudflared (Built-in PQC)`) AND `src/ui/pages/account.ts` (`#acctConnectionsCard`, `Per-Machine Bridge & Tunnel`).
- **Problem:** Two pages show nearly identical bridge/tunnel controls (`Copy Bridge Key`, `Copy Team / Harness Config`, `Rotate Machine Key`, `Start Bridge`, `Stop Bridge`), yet diverge silently (`Show Key` and `Named Cloudflare Tunnel Token` only exist on `Agents`, while `Account Inference API Key (lrk_...)` only exists on `Account`).
- **Confusion risk:** On both pages, `Copy Team / Harness Config` copies the **per-machine fallback bridge key** even though the text right above it instructs users to prefer the **account `lrk_` key** or **team `lrk_sk_` sub-key**.
- **Recommendation:** Make `Account & Machines` the single canonical home for Remote Access (Account `lrk_` key, Teams `lrk_sk_` sub-keys, and Tunnel/Bridge controls), move the `Named Tunnel Token` disclosure there, rename `Copy Team / Harness Config` to `Copy Local Machine Bridge Snippet` (under a collapsed `Advanced: Machine Fallback Bridge Key` section), and replace the duplicate card on `Agents` with a compact 1-line status banner + link to `/config/account#acctConnectionsCard`.

### 2. Consolidate Duplicate Theme Controls (`providers.ts` vs `layout.ts`)
- **Where:** `src/ui/pages/providers.ts` (`.theme-panel` slider at the very top of Card 1) AND `src/ui/pages/layout.ts` (`#themeSelect` dropdown in sidebar footer).
- **Problem:** The landing page (`/config/providers`) spends prime above-the-fold space on a continuous `0%–100%` Color Scheme slider that only appears on that one page, while the sidebar footer already displays a `Theme` (`Light / Dark / System`) selector on every page.
- **Recommendation:** Remove `.theme-panel` from `providers.ts` so **API Key & Provider Configuration** starts immediately at the top of the landing page. Keep `Theme` solely in the sidebar footer (optionally with an expandable contrast slider or `Balanced` option inside the sidebar control).

### 3. Split / Collapse the Overloaded Top Card on `Providers & Models` (`providers.ts`)
- **Where:** `src/ui/pages/providers.ts`, Card 1 (`Local Router Secure Key Configuration`).
- **Problem:** Card 1 stacks 5 distinct workflows before the user reaches the main provider catalog: (1) theme slider, (2) PQC status + two long `<details>` blocks (including a 15-line Modal `curl` example), (3) Provider API key input, (4) a 6-field + 4-checkbox + 4-button "Provider Model Manager (one model at a time)" form, and (5) a scrollable `Selected Provider Models` list — duplicating the catalog directly underneath it.
- **Recommendation:**
  - Keep Card 1 focused on **Add / Save Provider Key** (provider selector + PQC status badge + key input + Save).
  - Collapse "Manual Model Override Editor" behind a `<details>` drawer (auto-opened when clicking `Edit` on a model or `+ Add Custom Model`).
  - Move `Refresh VS Code Model Picker` out of the model-form button bar into the IDE/Agents bar (and explain in a tooltip what it updates).

### 4. Stop Jumping Scroll Position on Every Status Toast (`layout.ts`)
- **Where:** `src/ui/pages/layout.ts`, `setMessage()` (`window.scrollTo({ top: 0, behavior: 'smooth' })`).
- **Problem:** Every checkbox toggle, `+ Fallback` click, copy button, or save snaps the page back to `y = 0`, disrupting catalog browsing and trace inspection.
- **Recommendation:** Render `#message` as a fixed bottom-right floating toast (with auto-dismiss + close button) and remove `window.scrollTo`.

---

## Priority 2 — Button & Setting Clarity (Eliminate Jargon & Contradictions)

### 5. `Providers & Models` (`providers.ts` & `layout.ts`)
- **Contradictory auto-save vs `Save Curation`:** The subtitle says *"checks save automatically (Save Curation forces a refresh)"*, yet displays a prominent blue `Save Curation` button right next to `Curate endpoint models (serve only checked)`.
  - Rename *"Curation"* → **"Served Models"** and *"Curation configs"* → **"Model Presets"**.
  - Either make `Save Curation` a subtle `Force Sync` secondary action or remove it if toggling already persists reliably.
- **Cramped 5-button preset toolbar:** `Save as…`, `Load`, `Delete`, `Set as default`, `Clear default` crowd one line with a dropdown and text box. Group into `[Preset dropdown] [Load] [Save as…]` + a compact `More ▾` (`Set as default`, `Clear default`, `Delete`).
- **Ambiguous refresh buttons:** `Sync PQC keys` vs `Refresh All Provider Models` sit in different corners without explaining their scopes. Clarify as `Reload Vault Keys` (local encrypted store) vs `Fetch Live Upstream Models` (network `/models` discovery).
- **Ollama-centric filter phrasing:** `Only show models from configured providers in Ollama proxy` → `Hide unconfigured providers from served model lists`.

### 6. `Fallback Routes` (`fallback.ts`)
- **Dual editors side-by-side + auto-save ambiguity:** Shows both the drag-and-drop list (`#fallbackCandidateList`) AND the raw multiline textarea (`#fallbackModelsText`) simultaneously, plus `Save Chain` even though drag/toggle auto-saves.
  - Collapse the raw textarea behind `<details><summary>Advanced: Edit chain as plain text</summary>...</details>`.
  - Show `Save Chain` prominently only when creating a new chain or when raw text has unsaved edits; otherwise show a live `Saved ✓` pill.
- **Repeated prose:** *"The `fallback-models` route is the system safety net"* is repeated 3 separate times on the same page. Replace with one 2-line callout at the top and drop the redundant `How routing works` card (or collapse it).
- **Opaque PQC Sync buttons:** `Sync Now`, `Push Local`, and `Pull Latest` give no hint of difference. Add clear inline helper text or tooltips (`Sync Now`: smart newest-revision sync; keep `Push Local` / `Pull Latest` behind `Manual override ▾` unless a split-brain warning is active).
- **Candidate readiness legend:** Add a 1-line inline chip legend (`Ready` · `No Key` · `Disabled` · `Quarantined`) right above `#fallbackCandidateList`.

### 7. `Agents` (`agents.ts`)
- **Stale count & OS copy:**
  - Card 1 subtitle says *"the **two** agent harnesses it manages: `claude` and `codex`"* while rendering **four** harnesses (`Claude Code`, `Codex CLI`, `Hermes Agent`, `pi CLI`). Update to reflect all 4 harnesses.
  - `System-Wide Interception Hook` card mentions only `claude` and `codex` and hardcodes *"Windows User environment & WSL"* even on macOS/Linux.
- **Duplicate Verify/Test & redundant Save buttons:** Each harness has BOTH `Verify ...` in Card 1 AND `Test ... Endpoint` in its config card below (calling the exact same `verifyHarness()`), AND every `<select>` has `onchange="save...AgentConfig()"` right above a `Save ... Configuration` button. Keep one `Verify` action per harness and show an inline `Saved` status indicator instead of redundant save buttons.
- **Remove redundant bottom marketing card:** `Agent Ecosystem & CLI Shims` (lines 576–607) repeats the cards above it, cites internal tooling (`fcc-server`), and adds zero interactive controls.

### 8. `Account & Machines` (`account.ts`)
- **Clarify the 4 overlapping key/code types:** Add a compact 3-row "Which key should I use?" matrix at the top:
  - **Local machine apps** → `http://localhost:11434/v1` (no key needed)
  - **Your remote apps / devices** → Account Inference Key (`lrk_...`)
  - **Employees / per-agent attribution** → Team Scoped Sub-Key (`lrk_sk_...`)
- **Collapse raw cryptographic hashes:** Move `PQC Binding`, `Machine Hash`, `App Hash`, and `Signer` fingerprints from always-visible inline text into a clean `<details><summary>Cryptographic binding & lease details</summary>...</details>` drawer; surface only high-signal status (`Paired as <email> · BUSINESS · Verified PQC · Lease valid until <date>`).
- **De-duplicate PQC custody card:** `Built-In PQC Secrets & Device Custody` largely repeats information shown on `Providers & Models` and `Fallback Routes`. Merge into a single compact status row inside the main Account summary or collapsible details.

### 9. `Trajectories` (`trajectories.ts`)
- **Move data above the fold:** Collapse the 3-bullet `Where the log lives (PQC-encrypted at rest)` spec into a `<details>` toggle so `Chain health`, `Team Overview`, and `Recent trajectories` appear immediately on load.
- **Destructive button styling:** `Clear log` currently uses the primary blue `<button>` style while `Refresh` and `Export` use `.button-secondary`, making `Clear log` look like the primary CTA! Separate the 4 filter dropdowns onto a filter bar, put Export/Clear on an actions row, and style `Clear log` as a subtle danger button.
- **Human-readable health badges:** Render `never_answers`, `always_skipped`, `recent_error_spike`, and `missing_from_plan` as plain-English badges (`Unresponsive`, `Always Skipped`, `Error Spike`, `Not Scheduled`) with explanatory `title` tooltips.

### 10. `Prompt & Thinking` (`thinking.ts` & `layout.ts`)
- **Clarify `minimal` vs `low`:** Both options currently say "minimal" (`minimal — smallest reasoning budget` and `low — minimal reasoning`). Differentiate clearly (`minimal — lightest budget`, `low — brief reasoning`).
- **Fix Wafer ZDR copy mismatch:** `thinking.ts:70` says *"Zero Delay Reduction ... for GLM-5.1, Kimi-K2.6, and deepseek-v4-pro"* while `layout.ts:1929` reports `'ZDR active for GLM-5.1 and Kimi-K2.6'` (missing `deepseek-v4-pro`, and confirm whether `Wafer-ZDR` stands for **Zero Data Retention** rather than *Zero Delay Reduction*).
- **Responsive per-provider grid:** Change `#providerThinkingGrid` from fixed `grid-template-columns: 1fr 1fr` to `repeat(auto-fit, minmax(220px, 1fr))`.

### 11. Sidebar & `Token Efficiency` (`layout.ts`, `efficiency.ts`)
- **Sidebar header subtitle:** Replace `#ollamaVersionBadge` (`Ollama API v0.6.4+`) with Local Router's own running version & live status (`v1.2.25 · :11434`); move Ollama API compatibility version to a tooltip or Providers → IDE compatibility.
- **Group sidebar navigation:** Split flat 7-item list into **Routing** (`Providers & Models`, `Fallback Routes`, `Trajectories`), **Integrations** (`Agents`, `Prompt & Thinking`, `Account & Machines`), and **Guides** (`Token Efficiency`), and label the sidebar `♥` link clearly (e.g. `♥ Support`).
- **Token Efficiency page (`efficiency.ts`):** Purely static external-tool docs (367 lines, zero app settings). Keep as a tabbed or collapsible Guide so users aren't scrolling through 3 full install manuals, and add missing `Copy` buttons to the RTK hook snippets for parity with Ponytail/Headroom.

---

## Separate Repo Follow-Up (`local-router-dot-com`)
The website repository (`nbiish/local-router-dot-com`) also still ships the companion widget added in PR #29 (`cadd513`):
- `functions/api/v1/prestige.js`
- `public/dashboard.html` (`#codePetBox`)
- `public/js/dashboard.js` (`loadPrestige()`)
- `public/pet/packet.svg`
- `public/styles.css` (`.pet-wrap`)
- `tests/prestige.test.mjs`

Confirm with the operator whether to strip those from `local-router-dot-com` in a follow-up PR.
