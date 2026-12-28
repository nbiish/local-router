# Plan: Remove Prestige Companion & Record GUI Clarity Audit

- **Date (UTC):** `2026-12-28-05`
- **Branch:** `refactor/remove-companion-and-gui-audit`
- **Base:** `origin/main` (`eb641fc`)

## Threat Model
Removing dead UI markup (`#acctPacketPet`) and its client-side DOM updater (`acctPetStage`) from `/config/account` touches only the locally served HTML/JS configuration page and its unit tests. The main risks are: (1) accidentally breaking the inline `<script>` block on `/config/account` (which would disable pairing, key rotation, and team sub-key management), or (2) leaving dangling references or failing tests. We mitigate both by running `npm run build`, `npm run build:desktop-server`, `tests/ui-page-scripts-parse.test.mjs` (which parses every rendered `<script>` in `vm.Script`), and adding an explicit regression test confirming companion markup is absent and all in-page `#anchor` links resolve.

## Scope
1. **`src/ui/pages/account.ts`:**
   - Remove the `<div id="acctPacketPet" ...>` card ("Prestige Companion — Packet" SVG, status, stage, and disclaimer).
   - Remove the `acctPetStage` DOM update block inside `loadAccountStatus()`.
   - Fix the broken section jump-pill anchor on the same page (`href="#acctBridgeCard"` → `href="#acctConnectionsCard"`).
2. **Tests:**
   - Delete obsolete `tests/prestige-code-pet.test.mjs`.
   - Extend `tests/ui-page-scripts-parse.test.mjs` to assert:
     - `renderAccountPage()` renders zero companion/pet markup (`acctPacketPet`, `acctPetSvg`, `acctPetStage`, `Prestige Companion`).
     - Every in-page section jump-link (`href="#..."`) on `renderAccountPage()` points to a matching `id="..."` on the page.
3. **GUI/UX Clarity & Conciseness Audit:**
   - Record page-by-page findings across all 7 UI pages and `layout.ts` in `.agents/suggestions/2026-12-28-05-gui-clarity-and-ux-improvements.md`.
4. **Out of Scope (Flagged for Operator):**
   - Companion code in the separate website repository (`local-router-dot-com`: `functions/api/v1/prestige.js`, `public/dashboard.html`, `public/js/dashboard.js`, `public/pet/packet.svg`, `tests/prestige.test.mjs`) is noted for operator confirmation before modifying a separate repository.

## Verification Plan
- `npm run build && npm run build:desktop-server`
- `node --test tests/ui-page-scripts-parse.test.mjs tests/desktop-bundle-smoke.test.mjs`
- `grep -rn -iE "acctPacketPet|acctPet|Prestige Companion" src/ tests/` returns zero matches (outside the negative assertion in `tests/ui-page-scripts-parse.test.mjs`).
- Push branch and open PR to `main` (do not self-merge); verify CI passes.
