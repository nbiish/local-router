# Task: Remove Prestige Companion & Record GUI Clarity Audit

- **Branch:** `refactor/remove-companion-and-gui-audit`
- **Plan:** `.agents/plans/2026-12-28-05-remove-companion-and-gui-audit.md`
- **Suggestion Audit:** `.agents/suggestions/2026-12-28-05-gui-clarity-and-ux-improvements.md`
- **Status:** Verified locally; opening PR
- **Scope:** `src/ui/pages/account.ts`, `tests/prestige-code-pet.test.mjs` (deleted), `tests/ui-page-scripts-parse.test.mjs`, plan/task/suggestion records.

## Changes
- Removed the unused `Prestige Companion — Packet` markup (`#acctPacketPet`, `#acctPetSvg`, `#acctPetStatus`, `#acctPetStage`) and its `acctPetStage` DOM updater from `src/ui/pages/account.ts`.
- Fixed the broken section jump-pill anchor on `/config/account` (`href="#acctBridgeCard"` → `href="#acctConnectionsCard"`).
- Deleted obsolete `tests/prestige-code-pet.test.mjs`.
- Added regression coverage in `tests/ui-page-scripts-parse.test.mjs` asserting companion markup stays absent and every `#anchor` jump-link on `/config/account` resolves to an existing `id`.
- Recorded full page-by-page GUI clarity and button/setting UX audit in `.agents/suggestions/2026-12-28-05-gui-clarity-and-ux-improvements.md`.

## Verification
- `npm run build && npm run build:desktop-server` — passed (`local-router-server.cjs` 2.98 MB, v1.2.25 + 3 bundled PQC helpers).
- `node --test tests/ui-page-scripts-parse.test.mjs tests/desktop-bundle-smoke.test.mjs` — 10/10 passed.
- Residual grep for `acctPacketPet|acctPet|Prestige Companion|code.?pet` across `src/`, `src-tauri/src/`, `bin/`, `tests/` returned only the negative assertion in `tests/ui-page-scripts-parse.test.mjs`.
