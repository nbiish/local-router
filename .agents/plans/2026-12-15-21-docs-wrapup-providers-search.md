---
plan_format: ainish/plan/v1
slug: docs-wrapup-providers-search
date: 2026-12-15
status: done
branch: docs/providers-cross-search-docs
worktree: /Volumes/1tb-sandisk/code-external/local-router-worktrees/lr-docs-wrapup
task_record: .agents/tasks/2026-12-15-21-docs-wrapup-providers-search.md
operator: explicit-request
---

# Plan: Documentation & Coordination Wrap-Up for Cross-Provider Search (PR #47)

## 1. Problem

PR #47 (`9415a3f`) shipped the cross-provider model search bar with connected-provider live refresh on `/config/providers`, fixed live-refresh stale-cache re-injection and Groq's `LOCALROUTER_GROQ_API_KEY` lookup, patched `ws` to `8.23.2` (`GHSA-37g9-w4hg-h9qr`), and went live on both macOS and Windows/WSL. However, `README.md`, `llms.txt`, and the `.agents/` coordination records still describe the old `POST /api/refresh-endpoint-models` bulk-deselect contract and omit the final merge, security patch, Windows SSH verification, and live rollout evidence.

## 2. Anchor Facts

- PR #47 merged to `main` at `9415a3feb77ae58a034961a43a386d2776c87efa` with 4/4 GitHub Actions checks green (`Security Audit`, `ubuntu-latest`, `macos-latest`, `windows-latest`) — established from `gh pr view 47`.
- `llms.txt` lines 250 and 701 still describe the legacy `POST /api/refresh-endpoint-models` off-by-default bulk-deselect contract (`deselectedCount`) and omit `{ connectedOnly: true }` and `providerResults` — established from reading `llms.txt`.
- `README.md` does not yet document the cross-provider search bar on `/config/providers` and line 228 still references the removed fallback checkbox instead of `+ Fallback` — established from reading `README.md`.
- `npm run verify:plans` flagged `.agents/plans/2026-12-15-17-providers-cross-search-live-refresh.md` as `frontmatter-unclosed` — established from running `npm run verify:plans`.

## 3. Plan

### Goals

- Update `README.md` and `llms.txt` so user-facing and DOX contracts match the shipped `/config/providers` search UI, `POST /api/refresh-endpoint-models` contract, and test matrix.
- Bring `.agents/plans/`, `.agents/tasks/`, `.agents/comms/`, and `.agents/memories/` up to date with final merge, security patch, Windows SSH verification, and live deployment evidence, with zero `plans-doctor` errors on today's plans.

### Non-goals

- Modifying unrelated historical plans or pre-existing `plans-doctor` warnings from November 2026.
- Changing runtime code, dependencies, or `LICENSE`.

### Constraints and invariants

- English only (`node scripts/check-english-only.mjs` must pass).
- No secrets, tokens, or private identifiers in docs or `.agents/` records.
- No runtime regressions; docs-only diff scoped cleanly to documentation and `.agents/` records.

### Proposed architecture

Direct, minimal documentation updates in `README.md`, `llms.txt`, and `.agents/{plans,tasks,comms,memories}/` on an isolated docs worktree delivered via PR.

### Interfaces and data

- Documentation only (`README.md`, `llms.txt`, `.agents/` markdown files). No runtime API or schema changes.

### Files and symbols

- `README.md` — add cross-provider search documentation and update line 228 `+ Fallback` wording.
- `llms.txt` — add `9415a3f` release snapshot row, update Live Model Refresh & Discovery, update `POST /api/refresh-endpoint-models` API doc, and add `tests/providers-cross-search.integration.test.mjs` to the test matrix.
- `.agents/plans/2026-12-15-17-providers-cross-search-live-refresh.md` — conform frontmatter and sections to `ainish/plan/v1` with `status: done`.
- `.agents/plans/2026-12-15-21-docs-wrapup-providers-search.md` — plan of record for this docs wrap-up.
- `.agents/tasks/2026-12-15-17-providers-cross-search.md` — record PR #47 merge, `ws@8.23.2`, Windows teardown fix, CI 4/4 green, Windows SSH pass, and live rollout.
- `.agents/tasks/2026-12-15-21-docs-wrapup-providers-search.md` — task record for this docs wrap-up.
- `.agents/comms/2026-12-15-team.md` — append merge, rollout, and docs wrap-up lifecycle entries.
- `.agents/memories/2026-12-15-17-providers-cross-search.md` — add Windows teardown keep-alive/timer lesson and `ws@8.23.2` fix note.

### Alternatives considered

| Alternative | Why rejected |
|---|---|
| Leave `llms.txt` and `README.md` untouched | Leaves stale `POST /api/refresh-endpoint-models` bulk-deselect claims contradicting production code. |
| Fix all historical November 2026 `plans-doctor` errors in this PR | Out of scope for this wrap-up; risks churning unrelated historical records. |

### Risks and mitigations

| Risk | Mitigation |
|---|---|
| Contradictory docs or broken `plans-doctor` frontmatter | Run `npm run verify:plans` and verify zero errors/warnings on 2026-12-15 plans; run `node scripts/check-english-only.mjs`. |

## 4. Clarifications

### 4.1 Scope of documentation wrap-up

- **Question:** Which documentation surfaces need updating after PR #47?
- **Options:** 1. (Recommended) Update `README.md`, `llms.txt`, and today's `.agents/` records — aligns user docs, PRD/DOX, and fleet records; 2. Only `.agents/` records — leaves `README.md` and `llms.txt` stale.
- **Selected:** Update `README.md`, `llms.txt`, and today's `.agents/` records.
- **Trade-off accepted:** Leaves unrelated historical `plans-doctor` entries from November 2026 untouched.
- **asked:** resolved from code
- **resolved by:** Inspection of `README.md`, `llms.txt`, and `npm run verify:plans`.

## 5. Todos

- [x] **T1** Update `README.md` with cross-provider search docs and `+ Fallback` wording.
  - from: §3 | done when: `README.md` documents `/config/providers` cross-provider search + connected-only live refresh | verify: `git diff README.md`
- [x] **T2** Update `llms.txt` snapshot row, Live Model Refresh & Discovery, `POST /api/refresh-endpoint-models` contract, and test matrix.
  - from: §3 | done when: `llms.txt` matches shipped PR #47 behavior | verify: `git diff llms.txt`
- [x] **T3** Update `.agents/` plan, task, COMMS, and memory records to `ainish/plan/v1` compliance and final rollout evidence.
  - from: §3 | done when: `plans-doctor` reports zero errors/warnings for 2026-12-15 plans | verify: `npm run verify:plans`

## 6. Verification

- `node scripts/check-english-only.mjs` — exits 0 (`OK`).
- `npm run verify:plans` — zero errors or warnings on `.agents/plans/2026-12-15-*.md`.
- `git diff --stat` — docs and `.agents/` files only, zero secrets.

## 7. Open Decisions

- None.
