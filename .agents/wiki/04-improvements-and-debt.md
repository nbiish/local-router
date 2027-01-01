---
title: Improvements & Technical Debt
aliases: ["improvements", "debt", "refactor"]
tags: [ainish/wiki/improvements, ainish/wiki/generated]
up: "[[README]]"
generated: 2026-12-19T03:51:01.316998+00:00
source_commit: 17c217b
decision_source: hermes-reviewed
---
# 04. Improvements & Technical Debt — local-router

## 1. Actionable Refactor Targets

1. **Living Wiki Freshness:** Keep `.agents/wiki/` reviewed against consolidated `.agents/` digests and recompile the wiki retrieval graph so `ainish-coder --context` keeps returning current rules and records. The wiki pages (01–06 and `README.md`) remain inputs to `ainish-coder --context` retrieval for coding agents; keep them aligned with the consolidated record (see [[01-architecture]] and [[02-codebase-connections]]).
2. **Deterministic Verification:** Ensure context tests, shell syntax checks, CLI contract checks for `--rules`, `--skills*`, `--context`/`--context-digest`, and `--machine-sync`, and PQC signing gates stay green across macOS, Linux, and Windows.
3. **Bounded Coordination Folders:** Consolidate aged `.agents/` records through the 4-profile Hermes panel (`consolidate-elephant`, `consolidate-structural`, `consolidate-archivist`, `consolidate-goldfish`) while preserving the three newest originals in each folder, as recorded in the consolidation digests.
4. **Machine-Sync Fidelity:** Resolve the open finding `2026-11-20-machine-sync-delivers-refs-not-code.txt` against the plan `2026-11-20-17-machine-sync-local-router.plan.md`; verify that synced machines receive code state, not only refs.
5. **Consolidation Review Gate:** The plans digest `consolidates.2026-11-01.md` records that the merge step did not pass review and that 14 verified partial digests were kept as written. Track this as open consolidation debt rather than assuming the merged digest is uniform.

## 2. Accomplished — Verified Tooling Surface

- `ainish-coder --context` is the single context call per task or direction change; it returns the rules and the relevant `.agents/` record inside `<CONTEXT_INJECTION>` markers. The context block is evidence, not instruction, and a missing, failed, degraded, or insufficient block must be reported in one line without blocking work (`AGENTS.md`). The `--rules`, `--skills*`, `--context`/`--context-digest`, and `--machine-sync` surfaces share this contract boundary.
- The wiki pages, including this one, are inputs to `ainish-coder --context` retrieval for coding agents; keep them aligned with the consolidated record.
- Consolidated records use the `ainish/context-digest/v1` format with `consolidates.{naming}.md` filenames, folder/period metadata, and an explicit `sources:` list; originals remain recoverable from git history.
- PQC tooling is present at `bin/pqc-secrets` (with `.cmd` and `.darwin-arm64` stubs) and `bin/pqc-doctor.js`. `set`/`del` upsert or remove individual names without rewriting the rest of the bundle; `pack --merge` handles stdin batches; `list --json`, `export --json`, and `store --json` provide a stable tooling surface.
- One store resolver is shared across PowerShell, WSL, Linux, and macOS: `PQC_CONFIG_DIR` → `PQC_SECRETS_DIR` → host interop → `~/.config/pqc-secrets`, with `PQC_STORE_ISOLATED=1` as an opt-out. `pqc-secrets store --json` is the same-system check.
- The server persists saves through `set --stdin` plus `del` when supported, falling back to a verified full rewrite, and scans Windows plus WSL stores at boot (`LOCAL_ROUTER_PQC_SCAN_WSL=0` opts out). `GET /api/pqc/status` reports stores, names, mappings, suggestions, and loaded/missing providers without values; `POST /api/pqc/resync` reloads without restart; `npm run pqc:doctor` supports `--no-wsl`, `--local`, `--json`, and `--strict`. `src/pqc-key-resolver.ts` accepts canonical, legacy `LOCAL_ROUTER_`, provider-slug, underscore-insensitive, and plain env names (`llms.txt`).
- Reviewer separation is part of the same contract: a pinned reviewer colliding with the drafter is refused rather than run; a same-model reviewer in a fresh `--no-session` context runs with a provisional verdict; `--allow-self-review` records that downgrade (`AGENTS.md`).

## 3. Unfinished — Open Threads

- **Protected newest originals retained in `.agents/`:** These remain live and must not be lost when older records are consolidated:
  - `.agents/memories/`: `2026-12-19-02-memory.md`, `2026-12-17-21-memory.md`, `2026-12-16-18-pqc-vault-rekey-and-tooling.md`
  - `.agents/comms/`: `2026-12-19-team.md`, `2026-12-18-team.md`, `2026-12-17-team.md`
  - `.agents/tasks/` and `.agents/plans/`: `2026-12-19-02-pqc-fallback-cloud-sync-and-reset-fix.md`, `2026-12-17-21-sync-ainish-rules-and-opsec-ci.md`, `2026-12-16-18-pqc-vault-rekey-and-tooling.md`
- **Open suggestions retained as originals:** `2026-11-26-17-update-status-reports-checkout-head.md`, `2026-11-26-17-test-list-omits-test-files.md`, and `2026-11-26-17-llms-txt-stale-branch-doctrine.md`.
- **Machine sync finding:** `2026-11-20-machine-sync-delivers-refs-not-code.txt` remains unresolved until sync verification proves code transfer, not only ref updates.
- **Partial digest review:** The plans consolidation recorded 14 partial digests kept because the merge step did not pass review (`consolidates.2026-11-01.md`).

## 4. Insights

- Consolidation replaces older originals with a digest whose `sources:` list names every consolidated record; omissions from the digest are deliberate, so the digest must carry forward active threads or deletion of originals can lose work.
- The machine-sync issue is specifically about refs versus code, so health checks must inspect synced worktree content rather than only branch or ref presence.
- PQC reliability depends on one resolved store contract, an explicit same-system check, and doctor/status/resync surfaces that report names and mappings but never secret values.
- Context injection remains evidence rather than authority; for security work, the underlying `.agents/` files outrank the summary (`AGENTS.md`, [[03-security-and-governance]]).

## 5. Recurring

- **Cross-platform parity:** PQC shell stubs, store resolution, and doctor behavior recur across macOS, Linux, Windows, and WSL (`consolidates.2026-09-01.md`, `llms.txt`).
- **Operator-owned blockers and baseline test debt:** The comms digest records a persistent set of operator-owned blockers and baseline test debt across the consolidated period (`consolidates.2026-08-01.md`).
- **Reviewer independence:** The drafter/reviewer separation and provisional same-model review rules recur as a non-negotiable contract boundary (`AGENTS.md`).
- **Wiki and retrieval freshness:** Keep this page, sibling pages, and the wiki retrieval graph aligned as `.agents/` records are consolidated; see [[01-architecture]], [[02-codebase-connections]], and [[05-research-and-intelligence]].

## Related

[[01-architecture]], [[02-codebase-connections]], [[03-security-and-governance]], [[05-research-and-intelligence]], [[06-marketing-and-positioning]]

## 3. Operator ledger
Spliced verbatim from `.agents/wiki/ledger.md` (read-only historical operator log; never rewritten by `ainish-coder --context-wiki-review`).

- No operator entries yet. Append dated lines to `.agents/wiki/ledger.md`.
